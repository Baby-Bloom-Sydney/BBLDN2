/**
 * "Add goodwill line" (plan 07 row B1; brief §0.5; check 6): R1 order, the goodwill kind only (a Trial Shift kind is
 * refused before any read), whole pence above 0 and a reason; the line names no nanny; SQL's refusals pass through.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { userId: "a0700000-0000-4000-8000-000000000081", error: null as string | null },
  clients: 0,
  revalidated: [] as string[],
  addGoodwill: vi.fn(),
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { h.clients += 1; return { tag: "client" }; } }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => h.revalidated.push(p) }));
vi.mock("../store", () => ({ addGoodwill: h.addGoodwill }));

import { isAdminProof } from "@/lib/calls/admin-proof";
import { addBalanceGoodwill, type AddGoodwillRequest } from "./add-goodwill";

const PARENT = "b0700000-0000-4000-8000-000000000081";
const REQ: AddGoodwillRequest = { kind: "goodwill", pence: 30_000, note: "  Mia's first week, after the first nanny didn't work out  " };

beforeEach(() => {
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.gate = { userId: "a0700000-0000-4000-8000-000000000081", error: null };
  h.clients = 0;
  h.revalidated = [];
  h.addGoodwill.mockReset().mockResolvedValue({ status: "added", lineId: "d0700000-0000-4000-8000-000000000081" });
});

describe("addBalanceGoodwill", () => {
  it("adds the line as the proof's admin, with the trimmed reason and no nanny", async () => {
    await expect(addBalanceGoodwill(PARENT, REQ)).resolves.toEqual({ ok: true });
    const [proof, client, req] = h.addGoodwill.mock.calls[0];
    expect(isAdminProof(proof)).toBe(true);
    expect(client).toEqual({ tag: "client" });
    expect(req).toEqual({ parentUserId: PARENT, pence: 30_000, note: "Mia's first week, after the first nanny didn't work out", nannyId: null });
    expect(h.revalidated).toEqual([`/admin/users/${PARENT}/subscription`]);
  });

  it("flag off → balance_disabled, nothing read or written", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "");
    await expect(addBalanceGoodwill(PARENT, REQ)).resolves.toEqual({ ok: false, error: "balance_disabled" });
    expect([h.clients, h.addGoodwill.mock.calls.length]).toEqual([0, 0]);
  });

  it("not an admin → not_admin, nothing read or written", async () => {
    h.gate = { userId: "", error: "Unauthorized" };
    await expect(addBalanceGoodwill(PARENT, REQ)).resolves.toEqual({ ok: false, error: "not_admin" });
    expect([h.clients, h.addGoodwill.mock.calls.length]).toEqual([0, 0]);
  });

  it.each([
    ["a Trial Shift kind", { ...REQ, kind: "trial_shift" }],
    ["no kind", { pence: 30_000, note: "x" }],
    ["0 pence", { ...REQ, pence: 0 }],
    ["negative pence", { ...REQ, pence: -100 }],
    ["fractional pence", { ...REQ, pence: 10.5 }],
    ["pence as text", { ...REQ, pence: "30000" }],
    ["pence beyond the column", { ...REQ, pence: 2 ** 31 }],
    ["a blank reason", { ...REQ, note: "   " }],
    ["a reason over 500", { ...REQ, note: "x".repeat(501) }],
  ])("%s → invalid before any read", async (_label, req) => {
    await expect(addBalanceGoodwill(PARENT, req as AddGoodwillRequest)).resolves.toEqual({ ok: false, error: "invalid" });
    expect([h.clients, h.addGoodwill.mock.calls.length]).toEqual([0, 0]);
  });

  it("a parent id that isn't a uuid → invalid", async () => {
    await expect(addBalanceGoodwill("nope", REQ)).resolves.toEqual({ ok: false, error: "invalid" });
    expect(h.addGoodwill).not.toHaveBeenCalled();
  });

  it.each(["approved", "not_dfy", "invalid", "error"] as const)("SQL %s → that refusal", async (status) => {
    h.addGoodwill.mockResolvedValue({ status });
    await expect(addBalanceGoodwill(PARENT, REQ)).resolves.toEqual({ ok: false, error: status });
  });
});
