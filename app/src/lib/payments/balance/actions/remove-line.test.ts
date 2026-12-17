/**
 * "Remove" on a goodwill line (plan 07 row B1; brief §0.5; check 6): R1 order, the line id checked, SQL's refusals
 * passed through.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { userId: "a0700000-0000-4000-8000-000000000082", error: null as string | null },
  clients: 0,
  revalidated: [] as string[],
  removeLine: vi.fn(),
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { h.clients += 1; return { tag: "client" }; } }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => h.revalidated.push(p) }));
vi.mock("../store", () => ({ removeLine: h.removeLine }));

import { isAdminProof } from "@/lib/calls/admin-proof";
import { removeBalanceLine } from "./remove-line";

const PARENT = "b0700000-0000-4000-8000-000000000082";
const LINE = "d0700000-0000-4000-8000-000000000082";

beforeEach(() => {
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.gate = { userId: "a0700000-0000-4000-8000-000000000082", error: null };
  h.clients = 0;
  h.revalidated = [];
  h.removeLine.mockReset().mockResolvedValue({ status: "removed" });
});

describe("removeBalanceLine", () => {
  it("removes the line as the proof's admin and revalidates", async () => {
    await expect(removeBalanceLine(PARENT, { lineId: LINE })).resolves.toEqual({ ok: true });
    const [proof, client, req] = h.removeLine.mock.calls[0];
    expect(isAdminProof(proof)).toBe(true);
    expect(client).toEqual({ tag: "client" });
    expect(req).toEqual({ parentUserId: PARENT, lineId: LINE });
    expect(h.revalidated).toEqual([`/admin/users/${PARENT}/subscription`]);
  });

  it("flag off → balance_disabled; not an admin → not_admin; neither reads", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "false");
    await expect(removeBalanceLine(PARENT, { lineId: LINE })).resolves.toEqual({ ok: false, error: "balance_disabled" });
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    h.gate = { userId: "", error: "Unauthorized" };
    await expect(removeBalanceLine(PARENT, { lineId: LINE })).resolves.toEqual({ ok: false, error: "not_admin" });
    expect([h.clients, h.removeLine.mock.calls.length]).toEqual([0, 0]);
  });

  it.each([[{ lineId: "nope" }], [{}], [{ lineId: 7 }]])("a request %j that isn't a line id → invalid before any read", async (req) => {
    await expect(removeBalanceLine(PARENT, req as { lineId: string })).resolves.toEqual({ ok: false, error: "invalid" });
    expect([h.clients, h.removeLine.mock.calls.length]).toEqual([0, 0]);
  });

  it.each(["approved", "invalid", "error"] as const)("SQL %s → that refusal", async (status) => {
    h.removeLine.mockResolvedValue({ status });
    await expect(removeBalanceLine(PARENT, { lineId: LINE })).resolves.toEqual({ ok: false, error: status });
  });
});
