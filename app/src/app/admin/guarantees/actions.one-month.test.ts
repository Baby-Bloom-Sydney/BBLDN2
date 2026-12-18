/**
 * `recordGuarantee` under `ONE_MONTH_GUARANTEE_ENABLED` (brief 08 §0.1, §0.6, §0.11, §8; plan 08 R1, R14). With the
 * flag on, G1, G3 and G4 are refused before any read and G5 pays nothing out; with it off, today's behaviour holds
 * (`actions.test.ts` stays unchanged and pins the rest). The fake client is `actions.test.ts`'s harness.
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Op { table: string; kind: string; payload?: unknown; filters: Array<[string, ...unknown[]]> }
type Res = { data?: unknown; error?: { message: string; code?: string } | null; count?: number | null };

const h = vi.hoisted(() => ({
  admin: { userId: "admin-1", error: null as string | null },
  ops: [] as Op[],
  res: {} as Record<string, Res>,
}));

function client() {
  const chain = (table: string, kind: string, payload?: unknown) => {
    const op: Op = { table, kind, payload, filters: [] };
    h.ops.push(op);
    const out = () => {
      const v = h.res[`${table}:${kind}`];
      return { data: v?.data ?? null, error: v?.error ?? null, count: v?.count ?? null };
    };
    const b: Record<string, unknown> = {};
    for (const f of ["eq", "ilike", "limit", "in", "order"]) {
      b[f] = (...args: unknown[]) => { op.filters.push([f, ...args]); return b; };
    }
    b.select = (...args: unknown[]) => { op.filters.push(["select", ...args]); return b; };
    b.returns = () => b;
    b.maybeSingle = async () => out();
    b.single = async () => out();
    b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(out()).then(ok, ko);
    return b;
  };
  return {
    from: (t: string) => ({
      select: (...a: unknown[]) => (chain(t, "select") as { select: (...x: unknown[]) => unknown }).select(...a),
      insert: (p: unknown) => chain(t, "insert", p),
    }),
  };
}

vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.admin }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { recordGuarantee } from "./actions";

const FLAG = "ONE_MONTH_GUARANTEE_ENABLED";
const PARENT = "11111111-1111-4111-8111-111111111111";
const INPUT = { parentUserId: PARENT, promise: "G2", conditionMet: true, outcome: "money back on the call", paidOutPounds: "940.00", notes: "" };
const writes = (table: string) => h.ops.filter((o) => o.table === table && o.kind === "insert");

beforeEach(() => {
  h.admin = { userId: "admin-1", error: null };
  h.ops = [];
  h.res = {
    "parents:select": { data: { id: "par-1" } },
    "parent_subscriptions:select": { data: { placement_id: "pl-1", placed_at: null, satisfaction_window_ends_at: null } },
    "guarantee_events:insert": { data: { id: "ge-1" } },
    "nanny_placements:select": { count: 0 },
    "activity_logs:insert": {},
  };
});

afterEach(() => vi.unstubAllEnvs());

describe("flag on", () => {
  beforeEach(() => vi.stubEnv(FLAG, "true"));

  it.each(["G1", "G3", "G4"])("refuses %s as promise_retired before any read or write", async (promise) => {
    expect(await recordGuarantee({ ...INPUT, promise })).toEqual({ ok: false, error: "promise_retired" });
    expect(h.ops).toHaveLength(0);
  });

  it("refuses a non-admin first, then bad input with the validator's code, before the flag rule", async () => {
    h.admin = { userId: "", error: "Not authorized — admin role required" };
    expect(await recordGuarantee({ ...INPUT, promise: "G1" })).toEqual({ ok: false, error: "not_authorized" });
    h.admin = { userId: "admin-1", error: null };
    expect(await recordGuarantee({ ...INPUT, promise: "G9" })).toEqual({ ok: false, error: "invalid_promise" });
    expect(await recordGuarantee({ ...INPUT, promise: "G1", paidOutPounds: "-1" })).toEqual({ ok: false, error: "invalid_amount" });
    expect(h.ops).toHaveLength(0);
  });

  it("records money back (G2) with the refund to issue, and its audit row", async () => {
    expect(await recordGuarantee(INPUT)).toEqual({ ok: true, id: "ge-1" });
    expect(writes("guarantee_events")[0].payload).toEqual({
      parent_user_id: PARENT,
      placement_id: "pl-1",
      promise: "G2",
      condition_met: true,
      outcome: "money back on the call",
      paid_out_pence: 94000,
      notes: null,
      recorded_by: "admin-1",
    });
    expect(writes("activity_logs")[0].payload).toEqual({
      user_id: PARENT,
      action_type: "guarantee.recorded",
      action_details: { guarantee_event_id: "ge-1", promise: "G2", condition_met: true, paid_out_pence: 94000, recorded_by: "admin-1" },
    });
  });

  it("records we keep looking (G5) with no payout, whatever amount was sent", async () => {
    expect(await recordGuarantee({ ...INPUT, promise: "G5", conditionMet: false, paidOutPounds: "300.50" })).toEqual({ ok: true, id: "ge-1" });
    expect((writes("guarantee_events")[0].payload as Record<string, unknown>).paid_out_pence).toBe(0);
    expect((writes("activity_logs")[0].payload as { action_details: Record<string, unknown> }).action_details.paid_out_pence).toBe(0);
  });

  it("a second money back hits the once-per-family index → already_recorded, no audit row", async () => {
    h.res["guarantee_events:insert"] = { error: { message: "duplicate key value violates unique constraint", code: "23505" } };
    expect(await recordGuarantee(INPUT)).toEqual({ ok: false, error: "already_recorded" });
    expect(writes("activity_logs")).toHaveLength(0);
  });

  it("G4 never reaches the placement count: it is retired, not gated", async () => {
    expect(await recordGuarantee({ ...INPUT, promise: "G4" })).toEqual({ ok: false, error: "promise_retired" });
    expect(h.ops.some((o) => o.table === "nanny_placements")).toBe(false);
  });
});

describe.each([
  ["unset", undefined],
  ["empty", ""],
  ["false", "false"],
  ["TRUE", "TRUE"],
  ["1", "1"],
])("flag off (%s): today's behaviour", (_label, value) => {
  beforeEach(() => {
    if (value !== undefined) vi.stubEnv(FLAG, value);
  });

  it("records G1 as today", async () => {
    expect(await recordGuarantee({ ...INPUT, promise: "G1", paidOutPounds: "0" })).toEqual({ ok: true, id: "ge-1" });
    expect((writes("guarantee_events")[0].payload as Record<string, unknown>).promise).toBe("G1");
  });

  it("keeps the G4 gate: with no placements G4 is g4_not_enabled", async () => {
    expect(await recordGuarantee({ ...INPUT, promise: "G4" })).toEqual({ ok: false, error: "g4_not_enabled" });
    expect(h.ops.some((o) => o.table === "nanny_placements")).toBe(true);
  });

  it("saves G5's amount as typed", async () => {
    expect(await recordGuarantee({ ...INPUT, promise: "G5", paidOutPounds: "300.50" })).toEqual({ ok: true, id: "ge-1" });
    expect((writes("guarantee_events")[0].payload as Record<string, unknown>).paid_out_pence).toBe(30050);
  });
});
