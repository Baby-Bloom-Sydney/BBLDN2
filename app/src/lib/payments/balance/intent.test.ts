/**
 * The bill's one PaymentIntent (plan 07 R4–R6; 07a handoff 2). A stored intent is retrieved and checked; otherwise the
 * tax is calculated on the same pence (the customer's address, or GB only without one), refused unless its total is
 * the amount, then one unconfirmed card intent is made (marker, hooks, key `balance-intent-<bill>`) and stored before
 * any money moves. The charge confirms it off-session with key `balance-confirm-<pi>`; errors map on `error.code`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const stripe = vi.hoisted(() => ({
  customersRetrieve: vi.fn(),
  taxCreate: vi.fn(),
  piCreate: vi.fn(),
  piRetrieve: vi.fn(),
  piConfirm: vi.fn(),
}));
vi.mock("@/lib/stripe/client", () => ({
  getStripeClient: () => ({
    customers: { retrieve: stripe.customersRetrieve },
    tax: { calculations: { create: stripe.taxCreate } },
    paymentIntents: { create: stripe.piCreate, retrieve: stripe.piRetrieve, confirm: stripe.piConfirm },
  }),
}));

import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { getStripeClient } from "@/lib/stripe/client";
import { calculateTax, confirmOffSession, ensureBalanceIntent, reasonOf, stripeResultOf, taxTargetOf, type IntentRequest } from "./intent";

const PARENT = "b0700000-0000-4000-8000-000000000011";
const BILL = "f0700000-0000-4000-8000-000000000001";
const CUSTOMER = "cus_TEST07b";
const PI = "pi_TEST07b";
const CALC = "taxcalc_TEST07b";
const EXPIRES = 1_900_000_000;
const DUE = 79_000;

const intent = (over: Record<string, unknown> = {}) => ({
  id: PI, object: "payment_intent", amount: DUE, amount_received: 0, currency: "gbp", customer: CUSTOMER,
  status: "requires_payment_method", metadata: { bb_balance_bill: BILL, user_id: PARENT }, last_payment_error: null, ...over,
});
const request = (over: Partial<IntentRequest> = {}): IntentRequest => ({
  parentUserId: PARENT, billId: BILL, duePence: DUE, customerId: CUSTOMER, paymentIntentId: null, ...over,
});
const cardError = (code: string, pi: unknown = intent({ last_payment_error: { code } })) =>
  Object.assign(new Error("card error"), { type: "StripeCardError", code, payment_intent: pi });

let fake: FakeAdmin;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  Object.values(stripe).forEach((fn) => fn.mockReset());
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  log.mockClear();
  fake = fakeAdmin();
  stripe.customersRetrieve.mockResolvedValue({ id: CUSTOMER, object: "customer", address: { country: "GB", postal_code: "SW1A 1AA" } });
  stripe.taxCreate.mockResolvedValue({ id: CALC, amount_total: DUE, expires_at: EXPIRES });
  stripe.piCreate.mockResolvedValue(intent());
  fake.rpcResults.bill_store_intent = { data: { status: "stored", payment_intent_id: PI }, error: null };
});

describe("ensureBalanceIntent — a stored intent", () => {
  it("retrieves it and makes nothing new", async () => {
    stripe.piRetrieve.mockResolvedValue(intent());
    const got = await ensureBalanceIntent(fake.client, request({ paymentIntentId: PI }));
    expect(got).toEqual({ status: "ready", intent: intent() });
    expect(stripe.piRetrieve).toHaveBeenCalledWith(PI);
    expect(stripe.taxCreate).not.toHaveBeenCalled();
    expect(stripe.piCreate).not.toHaveBeenCalled();
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it.each([
    ["an amount other than the bill's due", { amount: DUE + 1 }],
    ["another currency", { currency: "eur" }],
    ["another bill's marker", { metadata: { bb_balance_bill: "x" } }],
    ["no marker", { metadata: {} }],
  ])("%s → mismatch, never confirmed", async (_label, over) => {
    stripe.piRetrieve.mockResolvedValue(intent(over));
    expect(await ensureBalanceIntent(fake.client, request({ paymentIntentId: PI }))).toEqual({ status: "mismatch" });
  });
});

describe("ensureBalanceIntent — a new intent", () => {
  it("calculates the tax from the customer's address on the same pence, inclusive", async () => {
    await ensureBalanceIntent(fake.client, request());
    expect(stripe.taxCreate).toHaveBeenCalledWith(
      { currency: "gbp", customer: CUSTOMER, line_items: [{ amount: DUE, reference: "dfy_balance", tax_behavior: "inclusive" }] },
      { idempotencyKey: `balance-tax-${BILL}` },
    );
  });

  it("a customer with no address is calculated with country GB only", async () => {
    stripe.customersRetrieve.mockResolvedValue({ id: CUSTOMER, object: "customer", address: null });
    await ensureBalanceIntent(fake.client, request());
    expect(stripe.taxCreate).toHaveBeenCalledWith(
      {
        currency: "gbp", customer_details: { address: { country: "GB" }, address_source: "billing" },
        line_items: [{ amount: DUE, reference: "dfy_balance", tax_behavior: "inclusive" }],
      },
      { idempotencyKey: `balance-tax-${BILL}` },
    );
  });

  it("makes one unconfirmed card intent with the marker and the tax hook, then stores it", async () => {
    const got = await ensureBalanceIntent(fake.client, request());
    expect(stripe.piCreate).toHaveBeenCalledWith(
      {
        amount: DUE, currency: "gbp", customer: CUSTOMER, payment_method_types: ["card"],
        metadata: { bb_balance_bill: BILL, user_id: PARENT }, hooks: { inputs: { tax: { calculation: CALC } } },
      },
      { idempotencyKey: `balance-intent-${BILL}` },
    );
    expect(fake.rpcCalls).toEqual([{
      fn: "bill_store_intent",
      args: { p_parent: PARENT, p_payment_intent: PI, p_tax_calculation: CALC, p_tax_expires_at: new Date(EXPIRES * 1000).toISOString() },
    }]);
    expect(got).toEqual({ status: "ready", intent: intent() });
  });

  it("a tax total other than the amount → mismatch, and no intent is made", async () => {
    stripe.taxCreate.mockResolvedValue({ id: CALC, amount_total: DUE + 13_167, expires_at: EXPIRES });
    expect(await ensureBalanceIntent(fake.client, request())).toEqual({ status: "mismatch" });
    expect(stripe.piCreate).not.toHaveBeenCalled();
  });

  it("a calculation with no id → error, and no intent is made", async () => {
    stripe.taxCreate.mockResolvedValue({ id: null, amount_total: DUE, expires_at: EXPIRES });
    expect(await ensureBalanceIntent(fake.client, request())).toEqual({ status: "error" });
    expect(stripe.piCreate).not.toHaveBeenCalled();
  });

  it("another intent already stored → that one, retrieved and checked", async () => {
    fake.rpcResults.bill_store_intent = { data: { status: "conflict", payment_intent_id: "pi_OTHER" }, error: null };
    stripe.piRetrieve.mockResolvedValue(intent({ id: "pi_OTHER" }));
    const got = await ensureBalanceIntent(fake.client, request());
    expect(stripe.piRetrieve).toHaveBeenCalledWith("pi_OTHER");
    expect(got).toEqual({ status: "ready", intent: intent({ id: "pi_OTHER" }) });
  });

  it.each([
    ["the store refuses", { data: { status: "invalid" }, error: null }],
    ["the store fails", { data: null, error: { message: "lock timeout", code: "55P03" } }],
  ])("%s → error (nothing confirmed)", async (_label, reply) => {
    fake.rpcResults.bill_store_intent = reply;
    expect(await ensureBalanceIntent(fake.client, request())).toEqual({ status: "error" });
  });

  it("a deleted customer → error", async () => {
    stripe.customersRetrieve.mockResolvedValue({ id: CUSTOMER, object: "customer", deleted: true });
    expect(await ensureBalanceIntent(fake.client, request())).toEqual({ status: "error" });
    expect(stripe.taxCreate).not.toHaveBeenCalled();
  });

  it("Stripe unreachable → error, logged by code only", async () => {
    stripe.taxCreate.mockRejectedValue(Object.assign(new Error("secret sk_test_x"), { type: "StripeConnectionError" }));
    expect(await ensureBalanceIntent(fake.client, request())).toEqual({ status: "error" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("sk_test_x");
  });

  it("refuses a request that doesn't fit before any call", async () => {
    expect(await ensureBalanceIntent(fake.client, request({ duePence: 0 }))).toEqual({ status: "error" });
    expect(await ensureBalanceIntent(fake.client, request({ billId: "x" }))).toEqual({ status: "error" });
    expect(stripe.customersRetrieve).not.toHaveBeenCalled();
  });
});

describe("confirmOffSession", () => {
  it("confirms the stored intent off-session with the saved card, keyed by the intent and the press", async () => {
    stripe.piConfirm.mockResolvedValue(intent({ status: "succeeded", amount_received: DUE }));
    const got = await confirmOffSession(intent() as never, "pm_card_visa", "press-1");
    expect(stripe.piConfirm).toHaveBeenCalledWith(PI, { payment_method: "pm_card_visa", off_session: true }, { idempotencyKey: `balance-confirm-${PI}-press-1` });
    expect(got).toEqual({ kind: "result", intent: intent({ status: "succeeded", amount_received: DUE }) });
  });

  it("authentication_required → that reason, with Stripe's intent", async () => {
    stripe.piConfirm.mockRejectedValue(cardError("authentication_required"));
    const got = await confirmOffSession(intent() as never, "pm_x", "press-1");
    expect(got).toEqual({ kind: "card_error", reason: "authentication_required", intent: intent({ last_payment_error: { code: "authentication_required" } }) });
  });

  it("any other card error → card_declined", async () => {
    stripe.piConfirm.mockRejectedValue(cardError("card_declined"));
    const got = await confirmOffSession(intent() as never, "pm_x", "press-1");
    expect(got.kind === "card_error" && got.reason).toBe("card_declined");
  });

  it("a card error without an intent object still answers its reason", async () => {
    stripe.piConfirm.mockRejectedValue(cardError("expired_card", null));
    expect(await confirmOffSession(intent() as never, "pm_x", "press-1")).toEqual({ kind: "card_error", reason: "card_declined", intent: null });
  });

  it("anything else → other (try again)", async () => {
    stripe.piConfirm.mockRejectedValue(Object.assign(new Error("down"), { type: "StripeAPIError" }));
    expect(await confirmOffSession(intent() as never, "pm_x", "press-1")).toEqual({ kind: "other" });
  });
});

describe("reasonOf", () => {
  it.each([
    [{ type: "StripeCardError", code: "authentication_required" }, "authentication_required"],
    [{ type: "StripeCardError", code: "card_declined" }, "card_declined"],
    [{ type: "StripeCardError", code: "insufficient_funds" }, "card_declined"],
    [{ type: "StripeInvalidRequestError", code: "authentication_required" }, "authentication_required"],
    [{ type: "StripeAPIError", code: "api_error" }, null],
    [new Error("plain"), null],
    ["text", null],
    [null, null],
  ])("%j → %s", (error, reason) => {
    expect(reasonOf(error)).toBe(reason);
  });
});

describe("stripeResultOf — what Stripe says, as a result to record (handoff 1)", () => {
  it("succeeded → the amount Stripe received", () => {
    expect(stripeResultOf(intent({ status: "succeeded", amount_received: DUE }) as never)).toEqual({
      paymentIntentId: PI, outcome: "succeeded", amountPence: DUE, reason: null,
    });
  });

  it.each([
    ["authentication_required", "authentication_required"],
    ["card_declined", "card_declined"],
    ["expired_card", "card_declined"],
  ])("a failed attempt (%s) → failed, %s", (code, reason) => {
    expect(stripeResultOf(intent({ last_payment_error: { code, type: "card_error" } }) as never)).toEqual({
      paymentIntentId: PI, outcome: "failed", amountPence: DUE, reason,
    });
  });

  it.each(["requires_confirmation", "processing", "requires_action", "canceled"])("%s → no result", (status) => {
    expect(stripeResultOf(intent({ status }) as never)).toBeNull();
  });

  it("an intent never attempted (no error) → no result", () => {
    expect(stripeResultOf(intent() as never)).toBeNull();
  });
});

describe("taxTargetOf and calculateTax — shared with the page's refresh (07c)", () => {
  it("targets the customer when she has an address, GB only when she has none, null when she is deleted", async () => {
    const client = getStripeClient();
    expect(await taxTargetOf(client, CUSTOMER)).toEqual({ customer: CUSTOMER });
    stripe.customersRetrieve.mockResolvedValueOnce({ id: CUSTOMER, object: "customer", address: null });
    expect(await taxTargetOf(client, CUSTOMER)).toEqual({ customer_details: { address: { country: "GB" }, address_source: "billing" } });
    stripe.customersRetrieve.mockResolvedValueOnce({ id: CUSTOMER, object: "customer", deleted: true });
    expect(await taxTargetOf(client, CUSTOMER)).toBeNull();
  });

  it("calculates on the bill's pence, tax-inclusive, keyed balance-tax-<bill> unless a key is given", async () => {
    const client = getStripeClient();
    const line = [{ amount: DUE, reference: "dfy_balance", tax_behavior: "inclusive" }];
    await calculateTax(client, request(), { customer: CUSTOMER });
    expect(stripe.taxCreate).toHaveBeenLastCalledWith({ currency: "gbp", customer: CUSTOMER, line_items: line }, { idempotencyKey: `balance-tax-${BILL}` });
    await calculateTax(client, request(), { customer: CUSTOMER }, "balance-tax-refresh-key");
    expect(stripe.taxCreate).toHaveBeenLastCalledWith({ currency: "gbp", customer: CUSTOMER, line_items: line }, { idempotencyKey: "balance-tax-refresh-key" });
  });
});
