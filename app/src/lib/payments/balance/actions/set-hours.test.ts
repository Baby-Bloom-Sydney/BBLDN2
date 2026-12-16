/**
 * "Edit hours" and "enter the hours" (plan 07 row B1, R2; brief §0.4; checks 4–5): R1 order; an edit with no reason is
 * refused before any read; hours are quarter steps in (0, 168]; "by hand" is refused once 06's invoice is in (the
 * invoice can only be overridden with a reason); after approval SQL answers `approved`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { userId: "a0700000-0000-4000-8000-000000000083", error: null as string | null },
  clients: 0,
  revalidated: [] as string[],
  setHours: vi.fn(),
  readBillPanel: vi.fn(),
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { h.clients += 1; return { tag: "client" }; } }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => h.revalidated.push(p) }));
vi.mock("../store", () => ({ setHours: h.setHours }));
vi.mock("../read", () => ({ readBillPanel: h.readBillPanel }));

import { isAdminProof } from "@/lib/calls/admin-proof";
import { setBalanceHours, type SetHoursActionRequest } from "./set-hours";

const PARENT = "b0700000-0000-4000-8000-000000000083";
const firstWeek = (status: string) => ({ placementId: "c0700000-0000-4000-8000-000000000083", startDate: "2027-02-08", weekStart: "2027-02-08",
  invoice: status === "found" ? { status, hours: 28, numbers: ["INV-0003"] } : { status } });
const panelWith = (status: string | null) => ({ ok: true, value: { firstWeek: status === null ? null : firstWeek(status) } });

beforeEach(() => {
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.gate = { userId: "a0700000-0000-4000-8000-000000000083", error: null };
  h.clients = 0;
  h.revalidated = [];
  h.setHours.mockReset().mockResolvedValue({ status: "set" });
  h.readBillPanel.mockReset().mockResolvedValue(panelWith("none"));
});

describe("setBalanceHours — edited", () => {
  it("28 → 30 with a reason: set as the proof's admin, with no panel read", async () => {
    await expect(setBalanceHours(PARENT, { source: "edited", hours: 30, reason: "  She worked Saturday too  " })).resolves.toEqual({ ok: true });
    const [proof, client, req] = h.setHours.mock.calls[0];
    expect(isAdminProof(proof)).toBe(true);
    expect(client).toEqual({ tag: "client" });
    expect(req).toEqual({ parentUserId: PARENT, hours: 30, source: "edited", reason: "She worked Saturday too" });
    expect(h.readBillPanel).not.toHaveBeenCalled();
    expect(h.revalidated).toEqual([`/admin/users/${PARENT}/subscription`]);
  });

  it.each([
    ["no reason", { source: "edited", hours: 30, reason: null }],
    ["a blank reason", { source: "edited", hours: 30, reason: "  " }],
    ["a reason over 500", { source: "edited", hours: 30, reason: "x".repeat(501) }],
    ["0 hours", { source: "edited", hours: 0, reason: "r" }],
    ["over 168 hours", { source: "edited", hours: 168.25, reason: "r" }],
    ["not a quarter hour", { source: "edited", hours: 28.1, reason: "r" }],
    ["hours as text", { source: "edited", hours: "28", reason: "r" }],
    ["an unknown source", { source: "invoice", hours: 28, reason: "r" }],
  ])("%s → invalid before any read", async (_label, req) => {
    await expect(setBalanceHours(PARENT, req as SetHoursActionRequest)).resolves.toEqual({ ok: false, error: "invalid" });
    expect([h.clients, h.readBillPanel.mock.calls.length, h.setHours.mock.calls.length]).toEqual([0, 0, 0]);
  });

  it("168 and 0.25 are allowed", async () => {
    await expect(setBalanceHours(PARENT, { source: "edited", hours: 168, reason: "r" })).resolves.toEqual({ ok: true });
    await expect(setBalanceHours(PARENT, { source: "edited", hours: 0.25, reason: "r" })).resolves.toEqual({ ok: true });
  });

  it("after approval → approved (SQL), with no panel read", async () => {
    h.setHours.mockResolvedValue({ status: "approved" });
    await expect(setBalanceHours(PARENT, { source: "edited", hours: 30, reason: "r" })).resolves.toEqual({ ok: false, error: "approved" });
    expect(h.readBillPanel).not.toHaveBeenCalled();
  });

  it("flag off or not an admin → refused before any read", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "");
    await expect(setBalanceHours(PARENT, { source: "edited", hours: 30, reason: "r" })).resolves.toEqual({ ok: false, error: "balance_disabled" });
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    h.gate = { userId: "", error: "Unauthorized" };
    await expect(setBalanceHours(PARENT, { source: "edited", hours: 30, reason: "r" })).resolves.toEqual({ ok: false, error: "not_admin" });
    expect([h.clients, h.readBillPanel.mock.calls.length, h.setHours.mock.calls.length]).toEqual([0, 0, 0]);
  });
});

describe("setBalanceHours — by hand", () => {
  it.each([["no invoice yet", "none"], ["the invoice read failed", "read_failed"], ["no first-week placement", null]])("%s → set by hand, no reason needed", async (_label, status) => {
    h.readBillPanel.mockResolvedValue(panelWith(status));
    await expect(setBalanceHours(PARENT, { source: "hand", hours: 28, reason: null })).resolves.toEqual({ ok: true });
    expect(h.setHours.mock.calls[0][2]).toEqual({ parentUserId: PARENT, hours: 28, source: "hand", reason: null });
  });

  it("a blank reason is no reason", async () => {
    await setBalanceHours(PARENT, { source: "hand", hours: 28, reason: "  " });
    expect(h.setHours.mock.calls[0][2]).toMatchObject({ reason: null });
  });

  it("06's invoice is in → invoice_found, nothing written", async () => {
    h.readBillPanel.mockResolvedValue(panelWith("found"));
    await expect(setBalanceHours(PARENT, { source: "hand", hours: 28, reason: null })).resolves.toEqual({ ok: false, error: "invoice_found" });
    expect(h.setHours).not.toHaveBeenCalled();
  });

  it.each([
    [{ ok: false, status: "error" }, "error"],
    [{ ok: false, status: "invalid" }, "invalid"],
    [{ ok: true, value: null }, "invalid"],
  ])("the panel read %j → %s, nothing written", async (read, error) => {
    h.readBillPanel.mockResolvedValue(read);
    await expect(setBalanceHours(PARENT, { source: "hand", hours: 28, reason: null })).resolves.toEqual({ ok: false, error });
    expect(h.setHours).not.toHaveBeenCalled();
  });

  it.each(["invalid", "error"] as const)("SQL %s → that refusal", async (status) => {
    h.setHours.mockResolvedValue({ status });
    await expect(setBalanceHours(PARENT, { source: "hand", hours: 28, reason: null })).resolves.toEqual({ ok: false, error: status });
  });
});
