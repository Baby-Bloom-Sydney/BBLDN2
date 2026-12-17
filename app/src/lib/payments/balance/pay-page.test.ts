/**
 * The payment page's and the done page's server read (plan 07 rows `[code]/page.tsx` and `done/page.tsx`; R5, R10;
 * 07b §10 items 4 and 6; the H1 ruling). The bill comes from the proof (the code is the key). A paid bill → paid; a
 * bill that isn't `link` or `failed`, or has no intent → invalid. Otherwise the stored intent is read from Stripe and
 * checked against the bill; what Stripe shows is recorded through `recordResult`; an expiring calculation is
 * refreshed; the client gets only the intent's client secret, the amount, the card's brand and last four (when the
 * saved card is on the intent's customer) and the confirmed nanny's first name. Neither id reaches the state.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const stripe = vi.hoisted(() => ({ piRetrieve: vi.fn(), refreshTax: vi.fn() }));
vi.mock("@/lib/stripe/client", () => ({ getStripeClient: () => ({ paymentIntents: { retrieve: stripe.piRetrieve } }) }));
vi.mock("./tax-refresh", async (original) => ({ ...(await original<typeof import("./tax-refresh")>()), refreshTax: stripe.refreshTax }));

import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { payableIntent, readPayDone, readPayPage, readSavedCard } from "./pay-page";
import { proveBalanceCode, type BalanceFamilyProof, type ProvenBill } from "./proof";

const PARENT = "b0700000-0000-4000-8000-0000000000c3";
const BILL = "f0700000-0000-4000-8000-0000000000c3";
const PLACEMENT = "e0700000-0000-4000-8000-0000000000c3";
const NANNY = "a0700000-0000-4000-8000-0000000000c3";
const NANNY_USER = "c0700000-0000-4000-8000-0000000000c3";
const CODE = "Pp0_-".repeat(8) + "abc";
const CUSTOMER = "cus_TEST07c3";
const PI = "pi_TEST07c3";
const SECRET = "pi_TEST07c3_secret_abc";
const PM = "pm_TEST07c3";
const DUE = 79_000;
const NOW = new Date("2026-12-23T10:00:00.000Z");

const billRow = (over: Record<string, unknown> = {}) => ({
  id: BILL, parent_user_id: PARENT, bill_charge_state: "link", bill_paid_at: null, bill_due_pence: DUE,
  bill_stripe_payment_intent_id: PI, bill_tax_calculation_id: "taxcalc_TEST07c3",
  bill_tax_calculation_expires_at: "2027-03-16T09:00:00.000Z", bill_confirmed_placement_id: PLACEMENT, ...over,
});
const intent = (over: Record<string, unknown> = {}) => ({
  id: PI, object: "payment_intent", amount: DUE, amount_received: 0, currency: "gbp", customer: CUSTOMER, client_secret: SECRET,
  status: "requires_payment_method", metadata: { bb_balance_bill: BILL, user_id: PARENT }, last_payment_error: null, ...over,
});
const card = (over: Record<string, unknown> = {}) => ({
  brand: "visa", last4: "4242", stripe_payment_method_id: PM, stripe_customer_id: CUSTOMER, ...over,
});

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
  fake = fakeAdmin({
    family_saved_cards: card(),
    nanny_placements: { nanny_id: NANNY },
    nannies: { user_id: NANNY_USER },
    user_profiles: { first_name: "  Sophie " },
  });
  stripe.piRetrieve.mockResolvedValue(intent());
  fake.rpcResults.bill_record_result = { data: { status: "already" }, error: null };
  await prove();
});

describe("readPayPage — the bill's own state first", () => {
  it.each([
    ["paid by date", { bill_paid_at: "2026-12-20T09:00:00.000Z" }, "paid"],
    ["paid by state", { bill_charge_state: "paid" }, "paid"],
    ["closed (nothing was due, so no link should exist)", { bill_charge_state: "closed", bill_paid_at: "2026-12-20T09:00:00.000Z" }, "invalid"],
    ["charging", { bill_charge_state: "charging" }, "invalid"],
    ["never charged or linked", { bill_charge_state: null }, "invalid"],
    ["with no intent", { bill_stripe_payment_intent_id: null }, "invalid"],
    ["with nothing due", { bill_due_pence: 0 }, "invalid"],
  ])("a bill %s → %s, with no Stripe call", async (_why, over, kind) => {
    await prove(over);
    expect(await readPayPage(fake.client, proof, bill, NOW)).toEqual({ kind });
    expect(stripe.piRetrieve).not.toHaveBeenCalled();
  });

  it("refuses a proof for another bill, or no proof", async () => {
    expect(await readPayPage(fake.client, proof, { ...bill, billId: "f0700000-0000-4000-8000-000000000999" }, NOW)).toEqual({ kind: "invalid" });
    expect(await readPayPage(fake.client, { ...proof } as BalanceFamilyProof, bill, NOW)).toEqual({ kind: "invalid" });
    expect(stripe.piRetrieve).not.toHaveBeenCalled();
  });
});

describe("readPayPage — the stored intent", () => {
  it("a link bill: the client secret, the amount, the saved card's brand and last four, the confirmed nanny", async () => {
    const got = await readPayPage(fake.client, proof, bill, NOW);
    expect(got).toEqual({ kind: "pay", clientSecret: SECRET, duePence: DUE, card: { brand: "visa", last4: "4242" }, nannyFirstName: "Sophie" });
    expect(stripe.piRetrieve).toHaveBeenCalledWith(PI);
    expect(JSON.stringify(got)).not.toContain(PM);
    expect(JSON.stringify(got)).not.toContain(CUSTOMER);
    expect(fake.ops.filter((o) => o.kind !== "select")).toEqual([]);
    expect(fake.ops.find((o) => o.table === "family_saved_cards")?.filters).toEqual([["eq", "parent_user_id", PARENT]]);
    expect(fake.ops.find((o) => o.table === "nanny_placements")?.filters).toEqual([["eq", "id", PLACEMENT]]);
  });

  it("a failed bill pays the same way; its failed attempt is recorded (already) and nothing else is written", async () => {
    await prove({ bill_charge_state: "failed" });
    stripe.piRetrieve.mockResolvedValue(intent({ last_payment_error: { code: "authentication_required" } }));
    const got = await readPayPage(fake.client, proof, bill, NOW);
    expect(got).toMatchObject({ kind: "pay", clientSecret: SECRET });
    expect(fake.rpcCalls).toEqual([{ fn: "bill_record_result", args: { p_payment_intent: PI, p_outcome: "failed", p_amount: DUE, p_reason: "authentication_required" } }]);
  });

  it.each([
    ["no saved card", { family_saved_cards: null }],
    ["a saved card on another customer", { family_saved_cards: card({ stripe_customer_id: "cus_OTHER" }) }],
  ])("%s → no saved-card button", async (_why, reads) => {
    Object.assign(fake.reads, reads);
    expect(await readPayPage(fake.client, proof, bill, NOW)).toMatchObject({ kind: "pay", card: null });
  });

  it.each([
    ["no confirmed placement", async () => prove({ bill_confirmed_placement_id: null })],
    ["a placement read that fails", async () => {
      fake.readErrors.nanny_placements = { message: "x", code: "42501" };
    }],
    ["a blank first name", async () => {
      fake.reads.user_profiles = { first_name: "  " };
    }],
    ["no profile", async () => {
      fake.reads.user_profiles = null;
    }],
  ])("%s → no nanny line, the page still shows", async (_why, setUp) => {
    await setUp();
    expect(await readPayPage(fake.client, proof, bill, NOW)).toMatchObject({ kind: "pay", nannyFirstName: null });
  });

  it("a succeeded intent is recorded and the page says already paid", async () => {
    stripe.piRetrieve.mockResolvedValue(intent({ status: "succeeded", amount_received: DUE }));
    fake.rpcResults.bill_record_result = { data: { status: "paid", parent_user_id: PARENT }, error: null };
    expect(await readPayPage(fake.client, proof, bill, NOW)).toEqual({ kind: "paid" });
    expect(fake.rpcCalls).toEqual([{ fn: "bill_record_result", args: { p_payment_intent: PI, p_outcome: "succeeded", p_amount: DUE, p_reason: null } }]);
  });

  it("a succeeded intent the bill can't record is still paid for the family, and logged for BAI", async () => {
    stripe.piRetrieve.mockResolvedValue(intent({ status: "succeeded", amount_received: DUE }));
    fake.rpcResults.bill_record_result = { data: null, error: { message: "x", code: "55P03" } };
    const log = vi.spyOn(console, "error");
    expect(await readPayPage(fake.client, proof, bill, NOW)).toEqual({ kind: "paid" });
    expect(JSON.stringify(log.mock.calls)).toContain("not_recorded");
  });

  it.each([
    ["processing", { status: "processing" }, "processing"],
    ["cancelled", { status: "canceled" }, "invalid"],
    ["of another amount", { amount: DUE + 1 }, "invalid"],
    ["in another currency", { currency: "usd" }, "invalid"],
    ["carrying another bill's marker", { metadata: { bb_balance_bill: "f0700000-0000-4000-8000-000000000999" } }, "invalid"],
    ["without a client secret", { client_secret: null }, "error"],
  ])("an intent %s → %s", async (_why, over, kind) => {
    stripe.piRetrieve.mockResolvedValue(intent(over));
    expect(await readPayPage(fake.client, proof, bill, NOW)).toEqual({ kind });
  });

  it("Stripe unreachable, or a card read that fails → error", async () => {
    stripe.piRetrieve.mockRejectedValueOnce(Object.assign(new Error("down"), { type: "StripeConnectionError" }));
    expect(await readPayPage(fake.client, proof, bill, NOW)).toEqual({ kind: "error" });
    fake.readErrors.family_saved_cards = { message: "x", code: "42501" };
    expect(await readPayPage(fake.client, proof, bill, NOW)).toEqual({ kind: "error" });
  });
});

describe("readPayPage — an expiring calculation (R5, the 7-day row)", () => {
  it("is refreshed on the same intent before the page shows, with the bill's facts", async () => {
    await prove({ bill_tax_calculation_expires_at: "2026-12-23T12:00:00.000Z" });
    stripe.refreshTax.mockResolvedValue({ status: "refreshed", intent: intent({ client_secret: SECRET }) });
    expect(await readPayPage(fake.client, proof, bill, NOW)).toMatchObject({ kind: "pay", clientSecret: SECRET });
    expect(stripe.refreshTax).toHaveBeenCalledWith(fake.client, {
      parentUserId: PARENT, billId: BILL, duePence: DUE, intent: intent(), oldCalculationId: "taxcalc_TEST07c3",
    });
  });

  it("a calculation with weeks left is not touched", async () => {
    await readPayPage(fake.client, proof, bill, NOW);
    expect(stripe.refreshTax).not.toHaveBeenCalled();
  });

  it.each(["mismatch", "error"])("a refresh that answers %s → error (no payment on a stale calculation)", async (status) => {
    await prove({ bill_tax_calculation_expires_at: "2026-12-01T00:00:00.000Z" });
    stripe.refreshTax.mockResolvedValue({ status });
    expect(await readPayPage(fake.client, proof, bill, NOW)).toEqual({ kind: "error" });
  });

  it.each(["mismatch", "error"])("a refresh that answers %s while the calculation has hours left → the page, on it", async (status) => {
    await prove({ bill_tax_calculation_expires_at: "2026-12-23T22:00:00.000Z" });
    stripe.refreshTax.mockResolvedValue({ status });
    expect(await readPayPage(fake.client, proof, bill, NOW)).toMatchObject({ kind: "pay", clientSecret: SECRET });
  });

  it("an expiry that can't be read, and a refresh that fails → error", async () => {
    await prove({ bill_tax_calculation_expires_at: "not a date" });
    stripe.refreshTax.mockResolvedValue({ status: "error" });
    expect(await readPayPage(fake.client, proof, bill, NOW)).toEqual({ kind: "error" });
  });
});

describe("readPayDone — records what Stripe says (07b §10 item 6)", () => {
  it("succeeded → recorded paid → done", async () => {
    stripe.piRetrieve.mockResolvedValue(intent({ status: "succeeded", amount_received: DUE }));
    fake.rpcResults.bill_record_result = { data: { status: "paid", parent_user_id: PARENT }, error: null };
    expect(await readPayDone(fake.client, proof, bill)).toEqual({ kind: "done" });
    expect(fake.rpcCalls).toHaveLength(1);
  });

  it.each([
    ["processing", { status: "processing" }, "processing"],
    ["a failed attempt", { last_payment_error: { code: "card_declined" } }, "back"],
    ["never attempted", {}, "back"],
    ["waiting for her bank", { status: "requires_action" }, "back"],
    ["cancelled", { status: "canceled" }, "invalid"],
  ])("%s → %s", async (_why, over, kind) => {
    stripe.piRetrieve.mockResolvedValue(intent(over));
    expect(await readPayDone(fake.client, proof, bill)).toEqual({ kind });
  });

  it("a bill already paid → done with no Stripe call; a closed one or charging → invalid", async () => {
    await prove({ bill_paid_at: "2026-12-20T09:00:00.000Z", bill_charge_state: "paid" });
    expect(await readPayDone(fake.client, proof, bill)).toEqual({ kind: "done" });
    await prove({ bill_paid_at: "2026-12-20T09:00:00.000Z", bill_charge_state: "closed" });
    expect(await readPayDone(fake.client, proof, bill)).toEqual({ kind: "invalid" });
    await prove({ bill_charge_state: "charging" });
    expect(await readPayDone(fake.client, proof, bill)).toEqual({ kind: "invalid" });
    expect(stripe.piRetrieve).not.toHaveBeenCalled();
  });

  it("Stripe unreachable → error", async () => {
    stripe.piRetrieve.mockRejectedValue(new Error("down"));
    expect(await readPayDone(fake.client, proof, bill)).toEqual({ kind: "error" });
  });
});

describe("payableIntent and readSavedCard", () => {
  it("hands back the checked intent", async () => {
    expect(await payableIntent(proof, bill)).toEqual({ kind: "intent", intent: intent() });
  });

  it("reads the saved card with its payment method for the server only; none and errors are their own answers", async () => {
    expect(await readSavedCard(fake.client, PARENT)).toEqual({ status: "found", card: { brand: "visa", last4: "4242", paymentMethodId: PM, customerId: CUSTOMER } });
    fake.reads.family_saved_cards = null;
    expect(await readSavedCard(fake.client, PARENT)).toEqual({ status: "none" });
    fake.reads.family_saved_cards = card({ last4: "42" });
    expect(await readSavedCard(fake.client, PARENT)).toEqual({ status: "error" });
    fake.readErrors.family_saved_cards = { message: "x" };
    expect(await readSavedCard(fake.client, PARENT)).toEqual({ status: "error" });
  });
});
