/**
 * `OneMonthView` (plan 08 row `OneMonthView.tsx`; brief 08 §0.2, §0.5, §0.8), the server half under the flag:
 * - `proveAdmin()` first: none → `notFound()`, nothing read.
 * - Money only for the families with a money-back (G2) row. `GuaranteeListRow` carries no family id, so the view
 *   reads those rows' owners itself (`guarantee_events`, G2 only, by id), zod-parsed. Each row's "Refunded" is its
 *   family's matched refunds since it was recorded; a family whose money, or a row whose owner, could not be read is
 *   "failed", never a zero figure.
 * - The Placement Guarantee lines log, with its cap.
 * - The RSC payload: rows, refunds, the log and the cap; nothing else.
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement } from "react";

const h = vi.hoisted(() => ({ proveAdmin: vi.fn(), readFamilyMoney: vi.fn(), readGoodwillLog: vi.fn(), fake: null as unknown as { client: unknown } }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("@/lib/calls/admin-proof", async (original) => ({ ...(await original<typeof import("@/lib/calls/admin-proof")>()), proveAdmin: h.proveAdmin }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.fake.client }));
vi.mock("@/lib/guarantees/read-money", () => ({ readFamilyMoney: h.readFamilyMoney }));
vi.mock("@/lib/guarantees/read-goodwill", async (original) => ({
  ...(await original<typeof import("@/lib/guarantees/read-goodwill")>()),
  readGoodwillLog: h.readGoodwillLog,
}));
vi.mock("./one-month-actions", () => ({ findOneMonthFamily: vi.fn() }));
vi.mock("./actions", () => ({ recordGuarantee: vi.fn() }));

import type { MatchedRefund } from "@/lib/guarantees/money";
import { fakeAdmin, type FakeAdmin, type Op } from "@/lib/payments/fake-admin.test-util";
import { OneMonthClient } from "./OneMonthClient";
import { OneMonthView } from "./OneMonthView";
import type { GuaranteeListRow } from "./types";

const PROOF = { kind: "admin_proof", userId: "a0800000-0000-4000-8000-000000000090" };
const OLIVIA = "b0800000-0000-4000-8000-000000000211";
const AHMED = "b0800000-0000-4000-8000-000000000212";
const ROW = (n: number) => `b0800000-0000-4000-8000-00000000070${n}`;
const MAR_1 = "2027-03-01T12:00:00.000Z";
const LOG = { status: "ok", truncated: false, entries: [] };

const row = (n: number, over: Partial<GuaranteeListRow> = {}): GuaranteeListRow => ({
  id: ROW(n), familyName: "Olivia Hartley", familyEmail: "olivia@example.test", promise: "G2", conditionMet: true,
  outcome: "Refund issued", paidOutPence: 94_000, notes: null, recordedBy: "BAI", recordedAt: MAR_1, ...over,
});

const refund = (pence: number, processedAt: string, payment: MatchedRefund["payment"]): MatchedRefund => ({ pence, processedAt, payment, source: "stripe" });
const moneyOf = (refunds: MatchedRefund[]) => ({ status: "ok", money: { refunds } });

const inChunk = (op: Op): unknown[] => (op.filters.find((f) => f[0] === "in")?.[2] as unknown[]) ?? [];
const EVENTS = [
  { id: ROW(1), parent_user_id: OLIVIA, paid_out_pence: 94_000, recorded_at: "2027-03-01T12:00:00+00:00" },
  { id: ROW(2), parent_user_id: AHMED, paid_out_pence: 50_000, recorded_at: "2027-03-02T12:00:00+00:00" },
];

let fake: FakeAdmin;
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake = fakeAdmin({ guarantee_events: (op: Op) => EVENTS.filter((e) => inChunk(op).includes(e.id)) });
  h.fake = fake;
  h.proveAdmin.mockReset().mockResolvedValue(PROOF);
  h.readGoodwillLog.mockReset().mockResolvedValue(LOG);
  h.readFamilyMoney.mockReset().mockResolvedValue(
    new Map<string, unknown>([
      [OLIVIA, moneyOf([refund(15_000, "2027-02-20T09:00:00.000Z", "deposit"), refund(15_000, "2027-03-02T09:00:00.000Z", "deposit")])],
      [AHMED, { status: "failed" }],
    ]),
  );
});

const view = async (rows: GuaranteeListRow[]) => (await OneMonthView({ rows })) as ReactElement<Record<string, unknown>>;

describe("OneMonthView", () => {
  it("not an admin: notFound(), nothing read", async () => {
    h.proveAdmin.mockResolvedValueOnce(null);
    await expect(view([row(1)])).rejects.toThrow("NOT_FOUND");
    expect(fake.ops).toHaveLength(0);
    expect(h.readFamilyMoney).not.toHaveBeenCalled();
    expect(h.readGoodwillLog).not.toHaveBeenCalled();
  });

  it("no money-back rows: no money read; the log read; the client with rows, refunds, log and cap only", async () => {
    const rows = [row(1, { promise: "G5", paidOutPence: 0 }), row(2, { promise: "G1", paidOutPence: 0 })];
    const out = await view(rows);
    expect(isValidElement(out)).toBe(true);
    expect(out.type).toBe(OneMonthClient);
    expect(Object.keys(out.props).sort()).toEqual(["goodwill", "goodwillLimit", "refunds", "rows"]);
    expect(out.props).toEqual({ rows, refunds: {}, goodwill: LOG, goodwillLimit: 500 });
    expect(fake.ops).toHaveLength(0);
    expect(h.readFamilyMoney).not.toHaveBeenCalled();
    expect(h.readGoodwillLog).toHaveBeenCalledWith(PROOF, fake.client);
  });

  it("money-back rows: their owners read by id, their families' money read once each", async () => {
    await view([row(1), row(2), row(3, { promise: "G5" })]);
    const events = fake.ops.filter((o) => o.table === "guarantee_events");
    expect(events).toHaveLength(1);
    expect(events[0].filters).toContainEqual(["eq", "promise", "G2"]);
    expect(inChunk(events[0])).toEqual([ROW(1), ROW(2)]);
    expect(h.readFamilyMoney).toHaveBeenCalledWith(PROOF, fake.client, [OLIVIA, AHMED]);
  });

  it("each money-back row's refunds since it was recorded; a family not read is failed; a row with no owner is failed", async () => {
    const out = await view([row(1), row(2), row(4)]);
    expect(out.props.refunds).toEqual({
      [ROW(1)]: { refundedPence: 15_000, stillToRefundPence: 79_000, latestAt: "2027-03-02T09:00:00.000Z", sources: ["stripe"] },
      [ROW(2)]: "failed",
      [ROW(4)]: "failed",
    });
  });

  it("the owners' read fails: every money-back row failed, no money read", async () => {
    fake.readErrors.guarantee_events = { message: "boom", code: "XX000" };
    const out = await view([row(1), row(2)]);
    expect(out.props.refunds).toEqual({ [ROW(1)]: "failed", [ROW(2)]: "failed" });
    expect(h.readFamilyMoney).not.toHaveBeenCalled();
  });

  it("an owner row that doesn't fit: every money-back row failed", async () => {
    fake.reads.guarantee_events = [{ id: ROW(1), parent_user_id: "not-a-uuid", paid_out_pence: 94_000, recorded_at: MAR_1 }];
    const out = await view([row(1)]);
    expect(out.props.refunds).toEqual({ [ROW(1)]: "failed" });
    expect(h.readFamilyMoney).not.toHaveBeenCalled();
  });

  it("the money read throws: every money-back row failed, the page still renders", async () => {
    h.readFamilyMoney.mockRejectedValueOnce(new TypeError("bad"));
    const out = await view([row(1)]);
    expect(out.props.refunds).toEqual({ [ROW(1)]: "failed" });
  });
});
