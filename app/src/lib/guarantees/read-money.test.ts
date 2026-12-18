/**
 * `readFamilyMoney` (plan 08 row `read-money.ts`, R3, R11, R13, R15; brief 08 §5): the families' `parent_subscriptions`
 * rows and processed `refund_requests` rows, by ids in chunks, zod-parsed. A failed read fails every family asked for;
 * a row that doesn't fit fails its own family. Logs carry codes only.
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { result: { userId: "a0800000-0000-4000-8000-000000000090", error: null as string | null } },
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate.result }));

import { proveAdmin, type AdminProof } from "@/lib/calls/admin-proof";
import { fakeAdmin, type FakeAdmin, type Op } from "@/lib/payments/fake-admin.test-util";
import { readFamilyMoney } from "./read-money";

const OLIVIA = "b0800000-0000-4000-8000-000000000211";
const AHMED = "b0800000-0000-4000-8000-000000000212";
const PLACEMENT = "b0800000-0000-4000-8000-000000000411";
const DEP_PI = "pi_DepositOlivia1";
const BILL_PI = "pi_BalanceOlivia1";

const subscription = (over: Record<string, unknown> = {}) => ({
  parent_user_id: OLIVIA, family_type: "dfy", deposit_pence: 15_000, deposit_paid_at: "2027-02-03T10:00:00+00:00",
  deposit_refunded_at: null, deposit_method: "card", deposit_stripe_payment_intent_id: DEP_PI, balance_pence: 79_000,
  bill_paid_at: "2027-02-15T12:00:00+00:00", bill_charge_state: "paid", bill_stripe_payment_intent_id: BILL_PI,
  bill_approved_at: "2027-02-15T11:00:00+00:00", bill_confirmed_placement_id: PLACEMENT, bill_owed_back_pence: 0,
  placement_id: PLACEMENT, satisfaction_window_ends_at: "2027-03-10T00:00:00+00:00",
  ...over,
});
const refund = (over: Record<string, unknown> = {}) => ({
  parent_user_id: OLIVIA, approved_amount_aud_cents: 15_000, refund_processed_at: "2027-03-01T10:00:00+00:00",
  calculation_breakdown: { source: "stripe_dashboard", payment_intent_id: DEP_PI, charge_id: "ch_1", refund_id: "re_1", currency: "gbp" },
  ...over,
});

/** Answers each `.in()` chunk with the rows whose parent is in it. */
const byChunk = (rows: Array<Record<string, unknown>>) => (op: Op) => {
  const ids = op.filters.find((f) => f[0] === "in")?.[2] as string[];
  return rows.filter((r) => ids.includes(r.parent_user_id as string));
};

let proof: AdminProof;
let fake: FakeAdmin;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  log.mockClear();
  proof = (await proveAdmin())!;
  fake = fakeAdmin({
    parent_subscriptions: byChunk([subscription()]),
    refund_requests: byChunk([refund()]),
  });
});

describe("readFamilyMoney", () => {
  it("throws a TypeError without a real admin proof, before any read", async () => {
    const lookAlike = Object.freeze({ kind: "admin_proof", userId: h.gate.result.userId }) as unknown as AdminProof;
    await expect(readFamilyMoney(lookAlike, fake.client, [OLIVIA])).rejects.toThrow(TypeError);
    expect(fake.ops).toHaveLength(0);
  });

  it("throws a TypeError for an id that is not a user id, before any read", async () => {
    await expect(readFamilyMoney(proof, fake.client, [OLIVIA, "x"])).rejects.toThrow(TypeError);
    expect(fake.ops).toHaveLength(0);
  });

  it("reads nothing for no families", async () => {
    expect((await readFamilyMoney(proof, fake.client, [])).size).toBe(0);
    expect(fake.ops).toHaveLength(0);
  });

  it("Olivia: her row and her processed refunds → the money, the deposit refund counted once", async () => {
    const read = (await readFamilyMoney(proof, fake.client, [OLIVIA, OLIVIA])).get(OLIVIA);
    expect(read?.status).toBe("ok");
    if (read?.status !== "ok") return;
    expect(read.money.feeActuallyPaidPence).toBe(79_000);
    expect(read.money.refundedPence).toBe(15_000);
    expect(read.money.deposit).toEqual({ status: "paid", pence: 15_000, paidAt: "2027-02-03T10:00:00.000Z", method: "card" });
    expect(read.money.windowEndsAt).toBe("2027-03-10T00:00:00.000Z");
    expect(read.money.paymentIds).toEqual({ deposit: DEP_PI, balance: BILL_PI });
  });

  it("asks only for processed refunds of the families asked for, and writes nothing", async () => {
    await readFamilyMoney(proof, fake.client, [OLIVIA]);
    const refunds = fake.ops.find((o) => o.table === "refund_requests")!;
    expect(refunds.filters).toContainEqual(["in", "parent_user_id", [OLIVIA]]);
    expect(refunds.filters).toContainEqual(["not", "refund_processed_at", "is"]);
    const subs = fake.ops.find((o) => o.table === "parent_subscriptions")!;
    expect(subs.filters).toContainEqual(["in", "parent_user_id", [OLIVIA]]);
    expect(fake.ops.every((o) => o.kind === "select")).toBe(true);
  });

  it("reads 150 families in chunks of 100 ids", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `c0800000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const result = await readFamilyMoney(proof, fake.client, ids);
    expect(result.size).toBe(150);
    const chunks = fake.ops.filter((o) => o.table === "parent_subscriptions").map((o) => (o.filters.find((f) => f[0] === "in")![2] as string[]).length);
    expect(chunks).toEqual([100, 50]);
  });

  it("a family with no row has no plan and £0.00, not a failure", async () => {
    const read = (await readFamilyMoney(proof, fake.client, [AHMED])).get(AHMED);
    expect(read).toMatchObject({ status: "ok", money: { hasPlan: false, feeActuallyPaidPence: 0 } });
  });

  it("a failed subscriptions or refunds read fails every family asked for, logged by code only", async () => {
    fake.readErrors.parent_subscriptions = { message: "olivia@example.com timed out", code: "57014" };
    const failed = await readFamilyMoney(proof, fake.client, [OLIVIA, AHMED]);
    expect([...failed.values()]).toEqual([{ status: "failed" }, { status: "failed" }]);
    fake.readErrors.parent_subscriptions = undefined;
    fake.readErrors.refund_requests = { message: "boom", code: "XX000" };
    expect((await readFamilyMoney(proof, fake.client, [OLIVIA])).get(OLIVIA)).toEqual({ status: "failed" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("olivia@example.com");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("guarantees.money"), { code: "57014" });
  });

  it("a row that doesn't fit fails its own family only", async () => {
    fake.reads.parent_subscriptions = byChunk([subscription({ deposit_pence: "150" }), subscription({ parent_user_id: AHMED, family_type: "self_serve" })]);
    const result = await readFamilyMoney(proof, fake.client, [OLIVIA, AHMED]);
    expect(result.get(OLIVIA)).toEqual({ status: "failed" });
    expect(result.get(AHMED)?.status).toBe("ok");
  });

  it("a refund row that doesn't fit fails its own family only", async () => {
    fake.reads.parent_subscriptions = byChunk([subscription(), subscription({ parent_user_id: AHMED })]);
    fake.reads.refund_requests = byChunk([refund({ approved_amount_aud_cents: -5 }), refund({ parent_user_id: AHMED })]);
    const result = await readFamilyMoney(proof, fake.client, [OLIVIA, AHMED]);
    expect(result.get(OLIVIA)).toEqual({ status: "failed" });
    expect(result.get(AHMED)?.status).toBe("ok");
  });

  it("a row whose family can't be told fails every family asked for", async () => {
    fake.reads.refund_requests = () => [{ parent_user_id: 7 }];
    expect((await readFamilyMoney(proof, fake.client, [OLIVIA])).get(OLIVIA)).toEqual({ status: "failed" });
  });

  it("two rows for one family fail that family", async () => {
    fake.reads.parent_subscriptions = byChunk([subscription(), subscription()]);
    expect((await readFamilyMoney(proof, fake.client, [OLIVIA])).get(OLIVIA)).toEqual({ status: "failed" });
  });

  it("an odd record (a paid deposit with no amount) fails closed", async () => {
    fake.reads.parent_subscriptions = byChunk([subscription({ deposit_pence: null })]);
    expect((await readFamilyMoney(proof, fake.client, [OLIVIA])).get(OLIVIA)).toEqual({ status: "failed" });
  });

  it("03's bank-transfer refund row (source only, no payment id) is the deposit's when it was paid by bank", async () => {
    fake.reads.parent_subscriptions = byChunk([subscription({ deposit_method: "bank_transfer", deposit_stripe_payment_intent_id: null })]);
    fake.reads.refund_requests = byChunk([refund({ calculation_breakdown: { source: "bank_transfer" } })]);
    const read = (await readFamilyMoney(proof, fake.client, [OLIVIA])).get(OLIVIA);
    expect(read?.status === "ok" && read.money.refunds).toEqual([
      { pence: 15_000, processedAt: "2027-03-01T10:00:00.000Z", payment: "deposit", source: "bank_transfer" },
    ]);
  });

  it.each([["a string", "x"], ["null", null], ["an array", [1]], ["a number id", { payment_intent_id: 5 }]])(
    "a breakdown that is %s matches nothing and is ignored",
    async (_label, breakdown) => {
      fake.reads.refund_requests = byChunk([refund({ calculation_breakdown: breakdown })]);
      const read = (await readFamilyMoney(proof, fake.client, [OLIVIA])).get(OLIVIA);
      expect(read?.status === "ok" && read.money.refundedPence).toBe(0);
    },
  );

  it("a thrown read fails every family asked for", async () => {
    fake.reads.refund_requests = () => {
      throw new Error("socket");
    };
    expect((await readFamilyMoney(proof, fake.client, [OLIVIA])).get(OLIVIA)).toEqual({ status: "failed" });
  });
});
