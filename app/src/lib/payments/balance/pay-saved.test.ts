/**
 * "Pay £X with Visa ending 4242" on the family's page (plan 07 row `[code]/actions.ts`; brief §4a (a)). The stored
 * intent (checked against the bill) is confirmed ON-session with the saved card, on the server, `use_stripe_sdk` so
 * Stripe.js can run her bank's check; key `balance-page-confirm-<pi>-<press>`. Stripe's answer: succeeded (recorded) or
 * processing → done; requires_action → the client runs `handleNextAction` with the secret it already has; a card error
 * or a failed attempt → declined; anything else → try again. Neither id is in any answer.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const stripe = vi.hoisted(() => ({ piRetrieve: vi.fn(), piConfirm: vi.fn() }));
vi.mock("@/lib/stripe/client", () => ({
  getStripeClient: () => ({ paymentIntents: { retrieve: stripe.piRetrieve, confirm: stripe.piConfirm } }),
}));

import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { payWithSaved } from "./pay-saved";
import { proveBalanceCode, type BalanceFamilyProof, type ProvenBill } from "./proof";

const PARENT = "b0700000-0000-4000-8000-0000000000c4";
const BILL = "f0700000-0000-4000-8000-0000000000c4";
const PRESS = "90700000-0000-4000-8000-0000000000c4";
const CODE = "Ps0_-".repeat(8) + "abc";
const CUSTOMER = "cus_TEST07c4";
const PI = "pi_TEST07c4";
const PM = "pm_TEST07c4";
const DUE = 79_000;

const billRow = (over: Record<string, unknown> = {}) => ({
  id: BILL, parent_user_id: PARENT, bill_charge_state: "failed", bill_paid_at: null, bill_due_pence: DUE,
  bill_stripe_payment_intent_id: PI, bill_tax_calculation_id: null, bill_tax_calculation_expires_at: null,
  bill_confirmed_placement_id: null, ...over,
});
const intent = (over: Record<string, unknown> = {}) => ({
  id: PI, object: "payment_intent", amount: DUE, amount_received: 0, currency: "gbp", customer: CUSTOMER, client_secret: "pi_x_secret_y",
  status: "requires_payment_method", metadata: { bb_balance_bill: BILL, user_id: PARENT }, last_payment_error: null, ...over,
});
const cardError = (code: string) => Object.assign(new Error("card"), { type: "StripeCardError", code, payment_intent: intent() });

let fake: FakeAdmin;
let proof: BalanceFamilyProof;
let bill: ProvenBill;

async function prove(over: Record<string, unknown> = {}): Promise<void> {
  fake.reads.parent_subscriptions = billRow(over);
  const got = await proveBalanceCode(fake.client, CODE);
  if (!got.ok) throw new Error("expected a proof");
  proof = got.proof;
  bill = got.bill;
  fake.ops.length = 0;
}

beforeEach(async () => {
  Object.values(stripe).forEach((fn) => fn.mockReset());
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake = fakeAdmin({ family_saved_cards: { brand: "visa", last4: "3184", stripe_payment_method_id: PM, stripe_customer_id: CUSTOMER } });
  stripe.piRetrieve.mockResolvedValue(intent());
  stripe.piConfirm.mockResolvedValue(intent({ status: "requires_action" }));
  fake.rpcResults.bill_record_result = { data: { status: "paid", parent_user_id: PARENT }, error: null };
  await prove();
});

describe("payWithSaved", () => {
  it("confirms the stored intent on-session with the saved card, keyed by the intent and the press", async () => {
    expect(await payWithSaved(fake.client, proof, bill, PRESS)).toEqual({ kind: "requires_action" });
    expect(stripe.piConfirm).toHaveBeenCalledWith(PI, { payment_method: PM, use_stripe_sdk: true }, { idempotencyKey: `balance-page-confirm-${PI}-${PRESS}` });
    expect(fake.ops.find((o) => o.table === "family_saved_cards")?.filters).toEqual([["eq", "parent_user_id", PARENT]]);
    const params = stripe.piConfirm.mock.calls[0][1] as Record<string, unknown>;
    expect(params).not.toHaveProperty("off_session");
  });

  it("a success is recorded through recordResult → done", async () => {
    stripe.piConfirm.mockResolvedValue(intent({ status: "succeeded", amount_received: DUE }));
    expect(await payWithSaved(fake.client, proof, bill, PRESS)).toEqual({ kind: "done" });
    expect(fake.rpcCalls).toEqual([{ fn: "bill_record_result", args: { p_payment_intent: PI, p_outcome: "succeeded", p_amount: DUE, p_reason: null } }]);
  });

  it.each([
    ["processing", { status: "processing" }, "done"],
    ["a failed attempt", { status: "requires_payment_method", last_payment_error: { code: "card_declined" } }, "declined"],
    ["an unexpected state", { status: "requires_capture" }, "try_again"],
  ])("Stripe answers %s → %s", async (_why, over, kind) => {
    stripe.piConfirm.mockResolvedValue(intent(over));
    expect(await payWithSaved(fake.client, proof, bill, PRESS)).toEqual({ kind });
  });

  it.each([
    ["a decline", cardError("card_declined"), "declined"],
    ["her bank wanting a check it can't run here", cardError("authentication_required"), "declined"],
    ["Stripe unreachable", Object.assign(new Error("down"), { type: "StripeConnectionError" }), "try_again"],
    ["an intent in another state", Object.assign(new Error("state"), { type: "StripeInvalidRequestError", code: "payment_intent_unexpected_state" }), "try_again"],
  ])("a thrown %s → %s, logged by code only", async (_why, thrown, kind) => {
    stripe.piConfirm.mockRejectedValue(thrown);
    const log = vi.spyOn(console, "error");
    expect(await payWithSaved(fake.client, proof, bill, PRESS)).toEqual({ kind });
    expect(JSON.stringify(log.mock.calls)).not.toContain(PM);
  });

  it("an intent already succeeded is recorded and answered done, with no confirm", async () => {
    stripe.piRetrieve.mockResolvedValue(intent({ status: "succeeded", amount_received: DUE }));
    expect(await payWithSaved(fake.client, proof, bill, PRESS)).toEqual({ kind: "done" });
    expect(stripe.piConfirm).not.toHaveBeenCalled();
    expect(fake.rpcCalls).toHaveLength(1);
  });

  it.each([
    ["a paid bill", async (): Promise<void> => prove({ bill_paid_at: "2026-12-20T09:00:00.000Z", bill_charge_state: "paid" }), "done"],
    ["a closed bill", async (): Promise<void> => prove({ bill_paid_at: "2026-12-20T09:00:00.000Z", bill_charge_state: "closed" }), "invalid"],
    ["a charging bill", async (): Promise<void> => prove({ bill_charge_state: "charging" }), "invalid"],
    ["no saved card", async (): Promise<void> => {
      fake.reads.family_saved_cards = null;
    }, "invalid"],
    ["a saved card on another customer", async (): Promise<void> => {
      fake.reads.family_saved_cards = { brand: "visa", last4: "4242", stripe_payment_method_id: PM, stripe_customer_id: "cus_OTHER" };
    }, "invalid"],
    ["a card read that fails", async (): Promise<void> => {
      fake.readErrors.family_saved_cards = { message: "x" };
    }, "try_again"],
    ["an intent that doesn't fit the bill", async (): Promise<void> => {
      stripe.piRetrieve.mockResolvedValue(intent({ amount: 1 }));
    }, "invalid"],
    ["a cancelled intent", async (): Promise<void> => {
      stripe.piRetrieve.mockResolvedValue(intent({ status: "canceled" }));
    }, "invalid"],
    ["an intent already processing", async (): Promise<void> => {
      stripe.piRetrieve.mockResolvedValue(intent({ status: "processing" }));
    }, "done"],
    ["Stripe unreachable on the read", async (): Promise<void> => {
      stripe.piRetrieve.mockRejectedValue(new Error("down"));
    }, "try_again"],
    ["a press id that isn't one", async (): Promise<void> => undefined, "invalid", "not-a-uuid"],
  ])("%s → %s, with no confirm", async (_why, setUp, kind, press = PRESS) => {
    await setUp();
    expect(await payWithSaved(fake.client, proof, bill, press)).toEqual({ kind });
    expect(stripe.piConfirm).not.toHaveBeenCalled();
  });
});
