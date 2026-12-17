/**
 * The balance link's family proof (plan 07 row `proof.ts`, R10; 07b §10 item 4). The code's format first (no read for
 * a bad one), then one read of the bill by `bill_link_code` only; no row → invalid; a row → a branded proof and the
 * bill's facts. A failed read → error. Nothing is written.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { isBalanceFamilyProof, proveBalanceCode } from "./proof";

const PARENT = "b0700000-0000-4000-8000-0000000000c1";
const BILL = "f0700000-0000-4000-8000-0000000000c1";
const PLACEMENT = "e0700000-0000-4000-8000-0000000000c1";
const CODE = "Bc0_-".repeat(8) + "abc";

const row = (over: Record<string, unknown> = {}) => ({
  id: BILL, parent_user_id: PARENT, bill_charge_state: "link", bill_paid_at: null, bill_due_pence: 79_000,
  bill_stripe_payment_intent_id: "pi_TEST07c", bill_tax_calculation_id: "taxcalc_TEST07c",
  bill_tax_calculation_expires_at: "2027-03-16T09:00:00+00:00", bill_confirmed_placement_id: PLACEMENT, ...over,
});

let fake: FakeAdmin;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  log.mockClear();
  fake = fakeAdmin({ parent_subscriptions: row() });
});

describe("proveBalanceCode", () => {
  it("finds the bill by its link code only, and issues a proof for that family", async () => {
    const got = await proveBalanceCode(fake.client, CODE);
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.proof).toMatchObject({ kind: "balance_family_proof", parentUserId: PARENT, billId: BILL });
    expect(isBalanceFamilyProof(got.proof)).toBe(true);
    expect(Object.isFrozen(got.proof)).toBe(true);
    expect(got.bill).toEqual({
      billId: BILL, parentUserId: PARENT, chargeState: "link", paid: false, duePence: 79_000, paymentIntentId: "pi_TEST07c",
      taxCalculationId: "taxcalc_TEST07c", taxExpiresAt: "2027-03-16T09:00:00+00:00", confirmedPlacementId: PLACEMENT,
    });
    expect(fake.ops).toHaveLength(1);
    expect(fake.ops[0]).toMatchObject({ table: "parent_subscriptions", kind: "select", filters: [["eq", "bill_link_code", CODE]] });
    expect(fake.rpcCalls).toEqual([]);
  });

  it.each([
    ["paid by its date", { bill_paid_at: "2026-12-16T09:00:00+00:00" }],
    ["paid by its state", { bill_charge_state: "paid" }],
  ])("marks a bill %s as paid", async (_why, over) => {
    fake.reads.parent_subscriptions = row(over);
    const got = await proveBalanceCode(fake.client, CODE);
    expect(got.ok && got.bill.paid).toBe(true);
  });

  it.each([
    ["not a string", 42],
    ["too short", "abc"],
    ["one character too many", `${CODE}x`],
    ["a character outside base64url", `${CODE.slice(0, 42)}=`],
    ["empty", ""],
  ])("refuses a code that is %s, with no read", async (_why, code) => {
    expect(await proveBalanceCode(fake.client, code)).toEqual({ ok: false, status: "invalid" });
    expect(fake.ops).toEqual([]);
  });

  it("refuses a code no bill holds (unknown, or replaced before it was stored)", async () => {
    fake.reads.parent_subscriptions = null;
    expect(await proveBalanceCode(fake.client, CODE)).toEqual({ ok: false, status: "invalid" });
  });

  it("answers error on a failed read, logged by code only", async () => {
    fake.readErrors.parent_subscriptions = { message: `no access to ${CODE}`, code: "42501" };
    expect(await proveBalanceCode(fake.client, CODE)).toEqual({ ok: false, status: "error" });
    expect(JSON.stringify(log.mock.calls)).not.toContain(CODE);
    expect(JSON.stringify(log.mock.calls)).toContain("42501");
  });

  it.each([
    ["a parent id that is not a uuid", { parent_user_id: "nope" }],
    ["an unknown state", { bill_charge_state: "refunded" }],
    ["a negative due", { bill_due_pence: -1 }],
  ])("answers error on a row with %s", async (_why, over) => {
    fake.reads.parent_subscriptions = row(over);
    expect(await proveBalanceCode(fake.client, CODE)).toEqual({ ok: false, status: "error" });
  });

  it("answers error when the client throws", async () => {
    fake.reads.parent_subscriptions = () => {
      throw new TypeError("network");
    };
    expect(await proveBalanceCode(fake.client, CODE)).toEqual({ ok: false, status: "error" });
  });
});

describe("isBalanceFamilyProof", () => {
  it("refuses a look-alike, a copy and anything else", async () => {
    const got = await proveBalanceCode(fake.client, CODE);
    if (!got.ok) throw new Error("expected a proof");
    expect(isBalanceFamilyProof({ ...got.proof })).toBe(false);
    expect(isBalanceFamilyProof({ kind: "balance_family_proof", parentUserId: PARENT, billId: BILL })).toBe(false);
    expect(isBalanceFamilyProof(null)).toBe(false);
    expect(isBalanceFamilyProof("proof")).toBe(false);
  });
});
