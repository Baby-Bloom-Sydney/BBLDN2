/**
 * The charge flow (plan 07 row B4; §0.9–0.10; R4, R6, R7; 07a handoffs 1, 2): claim → the bill's one PaymentIntent
 * (amount = due) → confirm off-session with the saved card → record what Stripe says. A card error records the
 * failure and sends the one fallback email through the link flow; anything else is retrieved and recorded, else the
 * claim is released with "try again". Nothing is marked paid without Stripe's succeeded.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  claimBill: vi.fn(),
  recordResult: vi.fn(),
  releaseClaim: vi.fn(),
  ensureBalanceIntent: vi.fn(),
  confirmOffSession: vi.fn(),
  emailBillLink: vi.fn(),
  retrieve: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("./store", () => ({ claimBill: m.claimBill, recordResult: m.recordResult, releaseClaim: m.releaseClaim }));
vi.mock("./intent", async (original) => ({
  ...(await original<typeof import("./intent")>()), ensureBalanceIntent: m.ensureBalanceIntent, confirmOffSession: m.confirmOffSession,
}));
vi.mock("./email-link", () => ({ emailBillLink: m.emailBillLink }));
vi.mock("@/lib/stripe/client", () => ({ getStripeClient: () => ({ paymentIntents: { retrieve: m.retrieve, confirm: m.confirm } }) }));

import type { AdminProof } from "@/lib/calls/admin-proof";
import type { AdminClient } from "@/lib/cohorts/db";
import { chargeBill } from "./charge";

const PARENT = "b0700000-0000-4000-8000-000000000011";
const BILL = "f0700000-0000-4000-8000-000000000001";
const PROOF = { kind: "admin_proof", userId: "a0700000-0000-4000-8000-000000000090" } as unknown as AdminProof;
const ADMIN = {} as AdminClient;
const DUE = 79_000;

const charging = (over: Record<string, unknown> = {}) => ({
  status: "charging", billId: BILL, duePence: DUE, customerId: "cus_1", paymentMethodId: "pm_card_visa",
  card: { brand: "visa", last4: "4242" }, paymentIntentId: null, ...over,
});
const pi = (over: Record<string, unknown> = {}) => ({
  id: "pi_1", amount: DUE, amount_received: 0, status: "requires_payment_method", last_payment_error: null, ...over,
});
const succeeded = () => pi({ status: "succeeded", amount_received: DUE });
const declined = (code: string) => pi({ last_payment_error: { code, type: "card_error" } });
const paidResult = { paymentIntentId: "pi_1", outcome: "succeeded", amountPence: DUE, reason: null };
const failedResult = (reason: string) => ({ paymentIntentId: "pi_1", outcome: "failed", amountPence: DUE, reason });

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.claimBill.mockResolvedValue(charging());
  m.ensureBalanceIntent.mockResolvedValue({ status: "ready", intent: pi() });
  m.releaseClaim.mockResolvedValue({ status: "released" });
  m.emailBillLink.mockResolvedValue({ status: "sent", count: 1 });
});

describe("chargeBill — success (4242)", () => {
  it("claims, confirms the stored-or-new intent off-session, records Stripe's succeeded → paid", async () => {
    m.confirmOffSession.mockResolvedValue({ kind: "result", intent: succeeded() });
    m.recordResult.mockResolvedValue({ status: "paid", parentUserId: PARENT });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "paid", pence: DUE });
    expect(m.claimBill).toHaveBeenCalledWith(PROOF, ADMIN, { parentUserId: PARENT, kind: "charge" });
    expect(m.ensureBalanceIntent).toHaveBeenCalledWith(ADMIN, { parentUserId: PARENT, billId: BILL, duePence: DUE, customerId: "cus_1", paymentIntentId: null });
    expect(m.confirmOffSession).toHaveBeenCalledWith(pi(), "pm_card_visa", expect.any(String));
    expect(m.recordResult).toHaveBeenCalledWith(ADMIN, paidResult);
    expect(m.releaseClaim).not.toHaveBeenCalled();
    expect(m.emailBillLink).not.toHaveBeenCalled();
  });

  it("the webhook recorded it first (already) → still paid", async () => {
    m.confirmOffSession.mockResolvedValue({ kind: "result", intent: succeeded() });
    m.recordResult.mockResolvedValue({ status: "already" });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "paid", pence: DUE });
  });

  it("a stored intent that already succeeded is recorded, never confirmed again", async () => {
    m.claimBill.mockResolvedValue(charging({ paymentIntentId: "pi_1" }));
    m.ensureBalanceIntent.mockResolvedValue({ status: "ready", intent: succeeded() });
    m.recordResult.mockResolvedValue({ status: "paid", parentUserId: PARENT });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "paid", pence: DUE });
    expect(m.confirmOffSession).not.toHaveBeenCalled();
  });

  it("Stripe took it but the bill couldn't record it → not_recorded (the panel reconciles); never released", async () => {
    m.confirmOffSession.mockResolvedValue({ kind: "result", intent: succeeded() });
    m.recordResult.mockResolvedValue({ status: "error" });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "not_recorded" });
    expect(m.releaseClaim).not.toHaveBeenCalled();
  });
});

describe("chargeBill — a card error (0341, 3184) → failed, then the one email", () => {
  it.each(["authentication_required", "card_declined"] as const)("%s: records the failure, then the link flow emails once", async (reason) => {
    m.confirmOffSession.mockResolvedValue({ kind: "card_error", reason, intent: declined(reason) });
    m.recordResult.mockResolvedValue({ status: "failed", parentUserId: PARENT });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "failed", reason, link: { status: "sent", count: 1 } });
    expect(m.recordResult).toHaveBeenCalledWith(ADMIN, failedResult(reason));
    expect(m.emailBillLink).toHaveBeenCalledTimes(1);
    expect(m.emailBillLink).toHaveBeenCalledWith(PROOF, ADMIN, PARENT);
    expect(m.recordResult.mock.invocationCallOrder[0]).toBeLessThan(m.emailBillLink.mock.invocationCallOrder[0]);
    expect(m.releaseClaim).not.toHaveBeenCalled();
  });

  it("the error carries no intent: the failure is recorded with the error's reason and the bill's amount", async () => {
    m.confirmOffSession.mockResolvedValue({ kind: "card_error", reason: "card_declined", intent: null });
    m.recordResult.mockResolvedValue({ status: "failed", parentUserId: PARENT });
    await chargeBill(PROOF, ADMIN, PARENT);
    expect(m.recordResult).toHaveBeenCalledWith(ADMIN, failedResult("card_declined"));
  });

  it("the webhook recorded the failure first (already) → still the one email from here", async () => {
    m.confirmOffSession.mockResolvedValue({ kind: "card_error", reason: "card_declined", intent: declined("card_declined") });
    m.recordResult.mockResolvedValue({ status: "already" });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toMatchObject({ status: "failed", reason: "card_declined" });
    expect(m.emailBillLink).toHaveBeenCalledTimes(1);
  });

  it("the failure couldn't be recorded → no email (the panel offers 'Email payment link' once it shows failed)", async () => {
    m.confirmOffSession.mockResolvedValue({ kind: "card_error", reason: "card_declined", intent: declined("card_declined") });
    m.recordResult.mockResolvedValue({ status: "error" });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "not_recorded" });
    expect(m.emailBillLink).not.toHaveBeenCalled();
  });
});

describe("chargeBill — anything else (R6): retrieve and record, else release and 'try again'", () => {
  it("Stripe unreachable on confirm, the retrieve shows succeeded → paid, not released", async () => {
    m.confirmOffSession.mockResolvedValue({ kind: "other" });
    m.retrieve.mockResolvedValue(succeeded());
    m.recordResult.mockResolvedValue({ status: "paid", parentUserId: PARENT });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "paid", pence: DUE });
    expect(m.retrieve).toHaveBeenCalledWith("pi_1");
    expect(m.releaseClaim).not.toHaveBeenCalled();
  });

  it("the retrieve shows a failed attempt → failed and the one email", async () => {
    m.confirmOffSession.mockResolvedValue({ kind: "other" });
    m.retrieve.mockResolvedValue(declined("authentication_required"));
    m.recordResult.mockResolvedValue({ status: "failed", parentUserId: PARENT });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toMatchObject({ status: "failed", reason: "authentication_required" });
    expect(m.emailBillLink).toHaveBeenCalledTimes(1);
  });

  it("the retrieve shows no attempt → released, try_again, nothing recorded", async () => {
    m.confirmOffSession.mockResolvedValue({ kind: "other" });
    m.retrieve.mockResolvedValue(pi());
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "try_again" });
    expect(m.releaseClaim).toHaveBeenCalledWith(PROOF, ADMIN, PARENT);
    expect(m.recordResult).not.toHaveBeenCalled();
  });

  it("the retrieve fails too → released, try_again", async () => {
    m.confirmOffSession.mockResolvedValue({ kind: "other" });
    m.retrieve.mockRejectedValue(new Error("down"));
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "try_again" });
    expect(m.releaseClaim).toHaveBeenCalledTimes(1);
  });

  it("processing → left charging for the panel's check", async () => {
    m.confirmOffSession.mockResolvedValue({ kind: "result", intent: pi({ status: "processing" }) });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "processing" });
    expect(m.releaseClaim).not.toHaveBeenCalled();
    expect(m.recordResult).not.toHaveBeenCalled();
  });

  it.each([["error", "try_again"], ["mismatch", "mismatch"]] as const)("the intent can't be made (%s) → released, %s, never confirmed", async (status, answer) => {
    m.ensureBalanceIntent.mockResolvedValue({ status });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: answer });
    expect(m.releaseClaim).toHaveBeenCalledTimes(1);
    expect(m.confirmOffSession).not.toHaveBeenCalled();
  });

  it("a claim with no saved card or customer → released, try_again", async () => {
    m.claimBill.mockResolvedValue(charging({ paymentMethodId: null }));
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "try_again" });
    expect(m.releaseClaim).toHaveBeenCalledTimes(1);
    expect(m.ensureBalanceIntent).not.toHaveBeenCalled();
  });
});

describe("chargeBill — refusals before any Stripe call", () => {
  it.each(["in_flight", "already", "no_card", "nothing_due", "not_approved", "invalid", "error"])("claim %s → that", async (status) => {
    m.claimBill.mockResolvedValue({ status });
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status });
    expect(m.ensureBalanceIntent).not.toHaveBeenCalled();
    expect(m.releaseClaim).not.toHaveBeenCalled();
  });

  it("a throw anywhere → error, never thrown", async () => {
    m.claimBill.mockRejectedValue(new Error("boom"));
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "error" });
  });
});

describe("chargeBill — the confirm's key, one per press", () => {
  const keyOf = (call: unknown[]): string => (call[2] as { idempotencyKey: string }).idempotencyKey;

  beforeEach(async () => {
    const { confirmOffSession } = await vi.importActual<typeof import("./intent")>("./intent");
    m.confirmOffSession.mockImplementation(confirmOffSession);
    m.recordResult.mockResolvedValue({ status: "paid", parentUserId: PARENT });
  });

  it("one press passes one key to the confirm call", async () => {
    m.confirm.mockResolvedValue(succeeded());
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "paid", pence: DUE });
    expect(m.confirm).toHaveBeenCalledTimes(1);
    expect(keyOf(m.confirm.mock.calls[0])).toMatch(/^balance-confirm-pi_1-[0-9a-f-]{36}$/);
  });

  it("a press after a release passes a new key, so Stripe is asked again rather than replaying the first answer", async () => {
    m.confirm.mockRejectedValueOnce(Object.assign(new Error("api error"), { type: "StripeAPIError", statusCode: 500 }));
    m.retrieve.mockResolvedValue(pi());
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "try_again" });
    expect(m.releaseClaim).toHaveBeenCalledTimes(1);
    m.confirm.mockResolvedValueOnce(succeeded());
    expect(await chargeBill(PROOF, ADMIN, PARENT)).toEqual({ status: "paid", pence: DUE });
    const [first, second] = m.confirm.mock.calls.map(keyOf);
    expect(first.startsWith("balance-confirm-pi_1-")).toBe(true);
    expect(second.startsWith("balance-confirm-pi_1-")).toBe(true);
    expect(second).not.toBe(first);
  });
});
