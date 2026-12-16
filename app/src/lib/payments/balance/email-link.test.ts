/**
 * The email-link flow (plan 07 row B5; §0.11, Q6; R7): no saved card, or BAI's Resend after a failure. The link claim
 * (no write) → the family's customer (made when she has none) → the bill's one unconfirmed PaymentIntent → the link
 * (the stored code, or a new one) → one email, worded by the bill's failure reason → only then the count.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  claimBill: vi.fn(),
  recordResult: vi.fn(),
  ensureBalanceIntent: vi.fn(),
  linkCodeFor: vi.fn(),
  recordLinkSent: vi.fn(),
  sendLinkEmail: vi.fn(),
  familyEmail: vi.fn(),
  customerFor: vi.fn(),
}));
vi.mock("./store", () => ({ claimBill: m.claimBill, recordResult: m.recordResult }));
vi.mock("./intent", async (original) => ({ ...(await original<typeof import("./intent")>()), ensureBalanceIntent: m.ensureBalanceIntent }));
vi.mock("./link", async (original) => ({ ...(await original<typeof import("./link")>()), linkCodeFor: m.linkCodeFor, recordLinkSent: m.recordLinkSent }));
vi.mock("./mail", () => ({ sendLinkEmail: m.sendLinkEmail, familyEmail: m.familyEmail }));
vi.mock("@/lib/payments/stripe-customer", () => ({ customerFor: m.customerFor }));

import type { AdminProof } from "@/lib/calls/admin-proof";
import type { AdminClient } from "@/lib/cohorts/db";
import { SITE_URL } from "@/lib/constants";
import { emailBillLink } from "./email-link";

const PARENT = "b0700000-0000-4000-8000-000000000011";
const BILL = "f0700000-0000-4000-8000-000000000001";
const CODE = "C".repeat(43);
const PROOF = { kind: "admin_proof", userId: "a0700000-0000-4000-8000-000000000090" } as unknown as AdminProof;
const ADMIN = {} as AdminClient;
const DUE = 79_000;

const claimed = (over: Record<string, unknown> = {}) => ({
  status: "claimed", billId: BILL, duePence: DUE, customerId: "cus_1", paymentMethodId: null, card: null, paymentIntentId: null, ...over,
});
const pi = (over: Record<string, unknown> = {}) => ({ id: "pi_1", amount: DUE, status: "requires_payment_method", ...over });

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.claimBill.mockResolvedValue(claimed());
  m.ensureBalanceIntent.mockResolvedValue({ status: "ready", intent: pi() });
  m.linkCodeFor.mockResolvedValue({ ok: true, code: CODE, failureReason: null });
  m.sendLinkEmail.mockResolvedValue("sent");
  m.recordLinkSent.mockResolvedValue({ status: "sent", code: CODE, count: 1 });
});

describe("emailBillLink — no saved card", () => {
  it("claims the link, keeps the bill's intent, emails the no-card wording, then counts", async () => {
    expect(await emailBillLink(PROOF, ADMIN, PARENT)).toEqual({ status: "sent", count: 1 });
    expect(m.claimBill).toHaveBeenCalledWith(PROOF, ADMIN, { parentUserId: PARENT, kind: "link" });
    expect(m.ensureBalanceIntent).toHaveBeenCalledWith(ADMIN, { parentUserId: PARENT, billId: BILL, duePence: DUE, customerId: "cus_1", paymentIntentId: null });
    expect(m.sendLinkEmail).toHaveBeenCalledWith(ADMIN, PARENT, { linkCase: "no_card", duePence: DUE, card: null, url: `${SITE_URL}/balance/${CODE}` });
    expect(m.recordLinkSent).toHaveBeenCalledWith(PROOF, ADMIN, PARENT, CODE);
    expect(m.sendLinkEmail.mock.invocationCallOrder[0]).toBeLessThan(m.recordLinkSent.mock.invocationCallOrder[0]);
  });

  it("no customer yet → one is made with her address and stored on her row", async () => {
    m.claimBill.mockResolvedValue(claimed({ customerId: null }));
    m.familyEmail.mockResolvedValue("olivia@example.com");
    m.customerFor.mockResolvedValue("cus_new");
    await emailBillLink(PROOF, ADMIN, PARENT);
    expect(m.customerFor).toHaveBeenCalledWith(ADMIN, PARENT, { id: BILL, stripe_customer_id: null }, "olivia@example.com");
    expect(m.ensureBalanceIntent.mock.calls[0][1].customerId).toBe("cus_new");
  });

  it("a stored intent is passed on, never remade", async () => {
    m.claimBill.mockResolvedValue(claimed({ paymentIntentId: "pi_stored" }));
    await emailBillLink(PROOF, ADMIN, PARENT);
    expect(m.ensureBalanceIntent.mock.calls[0][1].paymentIntentId).toBe("pi_stored");
  });
});

describe("emailBillLink — Resend after a failed charge", () => {
  it.each(["authentication_required", "card_declined"] as const)("keeps the failure's wording (%s) and the card", async (reason) => {
    m.claimBill.mockResolvedValue(claimed({ paymentIntentId: "pi_1", card: { brand: "visa", last4: "0341" } }));
    m.linkCodeFor.mockResolvedValue({ ok: true, code: CODE, failureReason: reason });
    m.recordLinkSent.mockResolvedValue({ status: "sent", code: CODE, count: 2 });
    expect(await emailBillLink(PROOF, ADMIN, PARENT)).toEqual({ status: "sent", count: 2 });
    expect(m.sendLinkEmail.mock.calls[0][2]).toMatchObject({ linkCase: reason, card: { brand: "visa", last4: "0341" } });
  });
});

describe("emailBillLink — refusals and failures", () => {
  it.each(["in_flight", "already", "nothing_due", "not_approved", "invalid", "error"])("claim %s → that, nothing else", async (status) => {
    m.claimBill.mockResolvedValue({ status });
    expect(await emailBillLink(PROOF, ADMIN, PARENT)).toEqual({ status });
    expect(m.ensureBalanceIntent).not.toHaveBeenCalled();
    expect(m.sendLinkEmail).not.toHaveBeenCalled();
  });

  it.each(["mismatch", "error"])("intent %s → that, no email", async (status) => {
    m.ensureBalanceIntent.mockResolvedValue({ status });
    expect(await emailBillLink(PROOF, ADMIN, PARENT)).toEqual({ status });
    expect(m.sendLinkEmail).not.toHaveBeenCalled();
  });

  it.each(["amount_mismatch", "unknown_intent", "error"])("the stored intent already succeeded but recording answers %s → not_recorded, no email", async (status) => {
    m.ensureBalanceIntent.mockResolvedValue({ status: "ready", intent: pi({ status: "succeeded", amount_received: DUE }) });
    m.recordResult.mockResolvedValue({ status });
    expect(await emailBillLink(PROOF, ADMIN, PARENT)).toEqual({ status: "not_recorded" });
    expect(m.sendLinkEmail).not.toHaveBeenCalled();
  });

  it("the stored intent already succeeded → recorded as paid, no email", async () => {
    m.ensureBalanceIntent.mockResolvedValue({ status: "ready", intent: pi({ status: "succeeded", amount_received: DUE }) });
    m.recordResult.mockResolvedValue({ status: "paid", parentUserId: PARENT });
    expect(await emailBillLink(PROOF, ADMIN, PARENT)).toEqual({ status: "paid" });
    expect(m.recordResult).toHaveBeenCalledWith(ADMIN, { paymentIntentId: "pi_1", outcome: "succeeded", amountPence: DUE, reason: null });
    expect(m.sendLinkEmail).not.toHaveBeenCalled();
  });

  it("the link code can't be read → error, no email", async () => {
    m.linkCodeFor.mockResolvedValue({ ok: false });
    expect(await emailBillLink(PROOF, ADMIN, PARENT)).toEqual({ status: "error" });
    expect(m.sendLinkEmail).not.toHaveBeenCalled();
  });

  it.each([["no_email", "no_email"], ["failed", "email_failed"]] as const)("email %s → %s, nothing counted", async (mailed, status) => {
    m.sendLinkEmail.mockResolvedValue(mailed);
    expect(await emailBillLink(PROOF, ADMIN, PARENT)).toEqual({ status });
    expect(m.recordLinkSent).not.toHaveBeenCalled();
  });

  it("emailed, but the bill kept another code → code_changed", async () => {
    m.recordLinkSent.mockResolvedValue({ status: "code_changed", count: 2 });
    expect(await emailBillLink(PROOF, ADMIN, PARENT)).toEqual({ status: "code_changed" });
  });

  it("emailed, but the count was refused or failed → not_counted", async () => {
    m.recordLinkSent.mockResolvedValue({ status: "in_flight" });
    expect(await emailBillLink(PROOF, ADMIN, PARENT)).toEqual({ status: "not_counted" });
  });

  it("making the customer throws → error", async () => {
    m.claimBill.mockResolvedValue(claimed({ customerId: null }));
    m.familyEmail.mockResolvedValue(null);
    m.customerFor.mockRejectedValue(new Error("customer store failed"));
    expect(await emailBillLink(PROOF, ADMIN, PARENT)).toEqual({ status: "error" });
  });
});
