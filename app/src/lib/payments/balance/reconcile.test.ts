/**
 * The panel's check with Stripe (07a handoff 1; the coordinator's H1 ruling): before the Bill panel shows, a stored
 * PaymentIntent on a bill that is not paid or closed is retrieved and what Stripe says is recorded through
 * `recordResult`. A `charging` claim is released only when Stripe shows no attempt and both the claim and the intent
 * are over 10 minutes old (a charge still running is never released). Never throws; nothing is emailed here (R7).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ recordResult: vi.fn(), releaseClaim: vi.fn(), retrieve: vi.fn() }));
vi.mock("./store", () => ({ recordResult: m.recordResult, releaseClaim: m.releaseClaim }));
vi.mock("@/lib/stripe/client", () => ({ getStripeClient: () => ({ paymentIntents: { retrieve: m.retrieve } }) }));

import type { AdminProof } from "@/lib/calls/admin-proof";
import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { reconcileBill, STALE_CLAIM_MS } from "./reconcile";

const PARENT = "b0700000-0000-4000-8000-000000000011";
const PROOF = { kind: "admin_proof", userId: "a0700000-0000-4000-8000-000000000090" } as unknown as AdminProof;
const NOW = new Date("2027-02-15T12:00:00.000Z");
const OLD = new Date(NOW.getTime() - STALE_CLAIM_MS - 1000);
const FRESH = new Date(NOW.getTime() - 60_000);
const DUE = 79_000;

const row = (over: Record<string, unknown> = {}) => ({
  bill_stripe_payment_intent_id: "pi_1", bill_charge_state: "charging", bill_paid_at: null, updated_at: OLD.toISOString(), ...over,
});
const pi = (over: Record<string, unknown> = {}) => ({
  id: "pi_1", amount: DUE, amount_received: 0, status: "requires_payment_method", last_payment_error: null,
  created: Math.floor(OLD.getTime() / 1000), ...over,
});

let fake: FakeAdmin;
beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake = fakeAdmin({ parent_subscriptions: row() });
  m.releaseClaim.mockResolvedValue({ status: "released" });
});

describe("reconcileBill — a stored intent", () => {
  it("Stripe shows succeeded → recorded as paid", async () => {
    m.retrieve.mockResolvedValue(pi({ status: "succeeded", amount_received: DUE }));
    m.recordResult.mockResolvedValue({ status: "paid", parentUserId: PARENT });
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("paid");
    expect(m.recordResult).toHaveBeenCalledWith(fake.client, { paymentIntentId: "pi_1", outcome: "succeeded", amountPence: DUE, reason: null });
    expect(fake.ops[0].filters).toContainEqual(["eq", "parent_user_id", PARENT]);
  });

  it.each(["failed", "link", null])("also from state %s (paid on the page, or the webhook lost)", async (state) => {
    fake.reads.parent_subscriptions = row({ bill_charge_state: state });
    m.retrieve.mockResolvedValue(pi({ status: "succeeded", amount_received: DUE }));
    m.recordResult.mockResolvedValue({ status: "paid", parentUserId: PARENT });
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("paid");
  });

  it("Stripe shows a failed attempt → recorded as failed, nothing released", async () => {
    m.retrieve.mockResolvedValue(pi({ last_payment_error: { code: "card_declined" } }));
    m.recordResult.mockResolvedValue({ status: "failed", parentUserId: PARENT });
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("failed");
    expect(m.recordResult.mock.calls[0][1]).toMatchObject({ outcome: "failed", reason: "card_declined" });
    expect(m.releaseClaim).not.toHaveBeenCalled();
  });

  it("already recorded → unchanged", async () => {
    m.retrieve.mockResolvedValue(pi({ last_payment_error: { code: "card_declined" } }));
    m.recordResult.mockResolvedValue({ status: "already" });
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("unchanged");
  });

  it("the record fails (wrong amount, lock timeout) → error, nothing else", async () => {
    m.retrieve.mockResolvedValue(pi({ status: "succeeded", amount_received: DUE }));
    m.recordResult.mockResolvedValue({ status: "amount_mismatch" });
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("error");
    expect(m.releaseClaim).not.toHaveBeenCalled();
  });

  it("a stuck charge (no attempt at Stripe, claim and intent over 10 minutes old) → released", async () => {
    m.retrieve.mockResolvedValue(pi());
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("released");
    expect(m.releaseClaim).toHaveBeenCalledWith(PROOF, fake.client, PARENT);
    expect(m.recordResult).not.toHaveBeenCalled();
  });

  it.each([
    ["the claim is recent", row({ updated_at: FRESH.toISOString() }), pi()],
    ["the intent is recent", row(), pi({ created: Math.floor(FRESH.getTime() / 1000) })],
    ["Stripe is still processing", row(), pi({ status: "processing" })],
    ["the bill is not charging", row({ bill_charge_state: "link" }), pi()],
  ])("%s → unchanged, never released", async (_label, r, intent) => {
    fake.reads.parent_subscriptions = r;
    m.retrieve.mockResolvedValue(intent);
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("unchanged");
    expect(m.releaseClaim).not.toHaveBeenCalled();
  });

  it("Stripe unreachable → error, nothing released or recorded", async () => {
    m.retrieve.mockRejectedValue(new Error("down"));
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("error");
    expect(m.releaseClaim).not.toHaveBeenCalled();
  });
});

describe("reconcileBill — no stored intent", () => {
  it("a charging claim over 10 minutes old → released (the intent was never made)", async () => {
    fake.reads.parent_subscriptions = row({ bill_stripe_payment_intent_id: null });
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("released");
    expect(m.retrieve).not.toHaveBeenCalled();
  });

  it("a recent charging claim → none", async () => {
    fake.reads.parent_subscriptions = row({ bill_stripe_payment_intent_id: null, updated_at: FRESH.toISOString() });
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("none");
    expect(m.releaseClaim).not.toHaveBeenCalled();
  });
});

describe("reconcileBill — nothing to check", () => {
  it.each([
    ["paid", row({ bill_paid_at: NOW.toISOString(), bill_charge_state: "paid" })],
    ["closed", row({ bill_charge_state: "closed" })],
    ["no bill state and no intent", row({ bill_stripe_payment_intent_id: null, bill_charge_state: null })],
    ["no family row", null],
  ])("%s → none, no Stripe call", async (_label, r) => {
    fake.reads.parent_subscriptions = r;
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("none");
    expect(m.retrieve).not.toHaveBeenCalled();
  });

  it("a failed read → error", async () => {
    fake.readErrors.parent_subscriptions = { message: "down" };
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("error");
  });

  it("a row that doesn't fit → error", async () => {
    fake.reads.parent_subscriptions = row({ bill_charge_state: "weird" });
    expect(await reconcileBill(PROOF, fake.client, PARENT, NOW)).toBe("error");
  });
});
