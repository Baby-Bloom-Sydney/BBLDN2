/**
 * The tax calculation's refresh on the payment page (plan 07 R5; §9 "7-day page"; brief §4a "the page still opens 7
 * days later"). A calculation lasts 90 days. When the stored one has expired, or expires within a day, a new one is
 * made on the same pence (the customer's address, or GB only), refused unless its total is the bill's; the intent's
 * `hooks` are pointed at it; and `bill_store_intent` is called with the SAME intent id, which keeps the intent and
 * stores the new calculation. Anything else → error. A fake clock stands in for the 90 days.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const stripe = vi.hoisted(() => ({ customersRetrieve: vi.fn(), taxCreate: vi.fn(), piUpdate: vi.fn() }));
vi.mock("@/lib/stripe/client", () => ({
  getStripeClient: () => ({
    customers: { retrieve: stripe.customersRetrieve },
    tax: { calculations: { create: stripe.taxCreate } },
    paymentIntents: { update: stripe.piUpdate },
  }),
}));

import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { needsTaxRefresh, refreshTax, TAX_REFRESH_MARGIN_MS, type RefreshRequest } from "./tax-refresh";

const PARENT = "b0700000-0000-4000-8000-0000000000c2";
const BILL = "f0700000-0000-4000-8000-0000000000c2";
const CUSTOMER = "cus_TEST07c";
const PI = "pi_TEST07c";
const OLD_CALC = "taxcalc_OLD07c";
const NEW_CALC = "taxcalc_NEW07c";
const DUE = 79_000;
const NEW_EXPIRES = 1_900_000_000;
const DAY_MS = 86_400_000;

const intent = (over: Record<string, unknown> = {}) => ({
  id: PI, object: "payment_intent", amount: DUE, currency: "gbp", customer: CUSTOMER, status: "requires_payment_method",
  metadata: { bb_balance_bill: BILL, user_id: PARENT }, ...over,
});
const request = (over: Partial<RefreshRequest> = {}): RefreshRequest => ({
  parentUserId: PARENT, billId: BILL, duePence: DUE, intent: intent() as never, oldCalculationId: OLD_CALC, ...over,
});

let fake: FakeAdmin;
beforeEach(() => {
  Object.values(stripe).forEach((fn) => fn.mockReset());
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake = fakeAdmin();
  stripe.customersRetrieve.mockResolvedValue({ id: CUSTOMER, object: "customer", address: { country: "GB" } });
  stripe.taxCreate.mockResolvedValue({ id: NEW_CALC, amount_total: DUE, expires_at: NEW_EXPIRES });
  stripe.piUpdate.mockImplementation(async (id: string) => intent({ id }));
  fake.rpcResults.bill_store_intent = { data: { status: "stored", payment_intent_id: PI }, error: null };
});

describe("needsTaxRefresh — a fake clock", () => {
  const stored = "2027-03-16T09:00:00.000Z";
  const at = (iso: string, plusMs = 0) => new Date(Date.parse(iso) + plusMs);

  it("is false while the calculation has more than a day left", () => {
    expect(needsTaxRefresh(stored, at(stored, -TAX_REFRESH_MARGIN_MS - 1))).toBe(false);
    expect(needsTaxRefresh(stored, at(stored, -89 * DAY_MS))).toBe(false);
  });

  it("is true within a day of expiry, at expiry and after it (the page opened 90+ days on)", () => {
    expect(needsTaxRefresh(stored, at(stored, -TAX_REFRESH_MARGIN_MS))).toBe(true);
    expect(needsTaxRefresh(stored, at(stored))).toBe(true);
    expect(needsTaxRefresh(stored, at(stored, 7 * DAY_MS))).toBe(true);
  });

  it("a page opened 7 days after the link needs no refresh (the calculation lasts 90 days)", () => {
    const made = Date.parse("2026-12-16T09:00:00.000Z");
    const expires = new Date(made + 90 * DAY_MS).toISOString();
    expect(needsTaxRefresh(expires, new Date(made + 7 * DAY_MS))).toBe(false);
  });

  it("is false when no calculation is stored, and true for a stored time that doesn't read", () => {
    expect(needsTaxRefresh(null, new Date())).toBe(false);
    expect(needsTaxRefresh("not a time", new Date())).toBe(true);
  });
});

describe("refreshTax", () => {
  it("makes a new calculation on the same pence, points the intent's hooks at it, and stores it on the same intent", async () => {
    const got = await refreshTax(fake.client, request());
    expect(got).toEqual({ status: "refreshed", intent: intent() });
    expect(stripe.taxCreate).toHaveBeenCalledWith(
      { currency: "gbp", customer: CUSTOMER, line_items: [{ amount: DUE, reference: "dfy_balance", tax_behavior: "inclusive" }] },
      { idempotencyKey: `balance-tax-${BILL}-after-${OLD_CALC}` },
    );
    expect(stripe.piUpdate).toHaveBeenCalledWith(PI, { hooks: { inputs: { tax: { calculation: NEW_CALC } } } }, {
      idempotencyKey: `balance-tax-hook-${PI}-${NEW_CALC}`,
    });
    expect(fake.rpcCalls).toEqual([{
      fn: "bill_store_intent",
      args: { p_parent: PARENT, p_payment_intent: PI, p_tax_calculation: NEW_CALC, p_tax_expires_at: new Date(NEW_EXPIRES * 1000).toISOString() },
    }]);
  });

  it("calculates with GB only for a customer with no address, and reads an expanded customer's id", async () => {
    stripe.customersRetrieve.mockResolvedValue({ id: CUSTOMER, object: "customer", address: null });
    await refreshTax(fake.client, request({ intent: intent({ customer: { id: CUSTOMER, object: "customer" } }) as never }));
    expect(stripe.customersRetrieve).toHaveBeenCalledWith(CUSTOMER);
    expect(stripe.taxCreate.mock.calls[0][0]).toMatchObject({ customer_details: { address: { country: "GB" }, address_source: "billing" } });
  });

  it("refuses a calculation whose total is not the bill's, and changes nothing", async () => {
    stripe.taxCreate.mockResolvedValue({ id: NEW_CALC, amount_total: DUE + 1, expires_at: NEW_EXPIRES });
    expect(await refreshTax(fake.client, request())).toEqual({ status: "mismatch" });
    expect(stripe.piUpdate).not.toHaveBeenCalled();
    expect(fake.rpcCalls).toEqual([]);
  });

  it.each([
    ["no customer on the intent", () => request({ intent: intent({ customer: null }) as never })],
    ["a deleted customer", () => {
      stripe.customersRetrieve.mockResolvedValue({ id: CUSTOMER, object: "customer", deleted: true });
      return request();
    }],
    ["a calculation without an id", () => {
      stripe.taxCreate.mockResolvedValue({ id: null, amount_total: DUE, expires_at: NEW_EXPIRES });
      return request();
    }],
    ["a calculation without an expiry", () => {
      stripe.taxCreate.mockResolvedValue({ id: NEW_CALC, amount_total: DUE, expires_at: null });
      return request();
    }],
    ["Stripe unreachable", () => {
      stripe.taxCreate.mockRejectedValue(Object.assign(new Error("down"), { type: "StripeConnectionError" }));
      return request();
    }],
    ["the hooks update refused", () => {
      stripe.piUpdate.mockRejectedValue(Object.assign(new Error("no"), { type: "StripeInvalidRequestError", code: "parameter_invalid" }));
      return request();
    }],
    ["the store refused", () => {
      fake.rpcResults.bill_store_intent = { data: { status: "conflict", payment_intent_id: "pi_OTHER" }, error: null };
      return request();
    }],
    ["a request that doesn't fit", () => request({ duePence: 0 })],
  ])("answers error on %s", async (_why, make) => {
    expect(await refreshTax(fake.client, make())).toEqual({ status: "error" });
  });
});
