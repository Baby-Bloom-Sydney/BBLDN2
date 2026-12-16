/**
 * The check-in ticks (plan 07 row B1; brief §0.7, §3): R1 order; the family and nanny ticks each take a short note;
 * "Not happy yet" takes an optional one; SQL's `already` and `no_placement` pass through.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { userId: "a0700000-0000-4000-8000-000000000084", error: null as string | null },
  clients: 0,
  revalidated: [] as string[],
  recordCheckin: vi.fn(),
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { h.clients += 1; return { tag: "client" }; } }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => h.revalidated.push(p) }));
vi.mock("../store", () => ({ recordCheckin: h.recordCheckin }));

import { isAdminProof } from "@/lib/calls/admin-proof";
import { recordBalanceCheckin, type RecordCheckinRequest } from "./record-checkin";

const PARENT = "b0700000-0000-4000-8000-000000000084";

beforeEach(() => {
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.gate = { userId: "a0700000-0000-4000-8000-000000000084", error: null };
  h.clients = 0;
  h.revalidated = [];
  h.recordCheckin.mockReset().mockResolvedValue({ status: "recorded", checkinId: "d0700000-0000-4000-8000-000000000084" });
});

describe("recordBalanceCheckin", () => {
  it.each(["family", "nanny"] as const)("%s with a note → recorded as the proof's admin", async (side) => {
    await expect(recordBalanceCheckin(PARENT, { side, note: "  All going well  " })).resolves.toEqual({ ok: true });
    const [proof, client, req] = h.recordCheckin.mock.calls[0];
    expect(isAdminProof(proof)).toBe(true);
    expect(client).toEqual({ tag: "client" });
    expect(req).toEqual({ parentUserId: PARENT, side, note: "All going well" });
    expect(h.revalidated).toEqual([`/admin/users/${PARENT}/subscription`]);
  });

  it.each([[null], ["  "], ["x"]])("not_happy with note %j → recorded (blank → none)", async (note) => {
    await expect(recordBalanceCheckin(PARENT, { side: "not_happy", note })).resolves.toEqual({ ok: true });
    expect(h.recordCheckin.mock.calls[0][2]).toEqual({ parentUserId: PARENT, side: "not_happy", note: note === "x" ? "x" : null });
  });

  it.each([
    ["family with no note", { side: "family", note: null }],
    ["nanny with a blank note", { side: "nanny", note: "  " }],
    ["a note over 500", { side: "family", note: "x".repeat(501) }],
    ["not_happy with a note over 500", { side: "not_happy", note: "x".repeat(501) }],
    ["an unknown side", { side: "both", note: "x" }],
  ])("%s → invalid before any read", async (_label, req) => {
    await expect(recordBalanceCheckin(PARENT, req as RecordCheckinRequest)).resolves.toEqual({ ok: false, error: "invalid" });
    expect([h.clients, h.recordCheckin.mock.calls.length]).toEqual([0, 0]);
  });

  it("flag off or not an admin → refused before any read", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "");
    await expect(recordBalanceCheckin(PARENT, { side: "family", note: "x" })).resolves.toEqual({ ok: false, error: "balance_disabled" });
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    h.gate = { userId: "", error: "Unauthorized" };
    await expect(recordBalanceCheckin(PARENT, { side: "family", note: "x" })).resolves.toEqual({ ok: false, error: "not_admin" });
    expect([h.clients, h.recordCheckin.mock.calls.length]).toEqual([0, 0]);
  });

  it.each(["already", "no_placement", "invalid", "error"] as const)("SQL %s → that refusal", async (status) => {
    h.recordCheckin.mockResolvedValue({ status });
    await expect(recordBalanceCheckin(PARENT, { side: "family", note: "x" })).resolves.toEqual({ ok: false, error: status });
  });
});
