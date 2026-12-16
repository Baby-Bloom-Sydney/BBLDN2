/**
 * "Approve and send bill" (plan 07 row B1; brief §0.7–0.8; checks 8–9): R1 order, then the approve flow with the
 * proof, the client and the server's clock; its refusals pass through; `email` says whether email B went.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { userId: "a0700000-0000-4000-8000-000000000085", error: null as string | null },
  clients: 0,
  revalidated: [] as string[],
  approveAndSend: vi.fn(),
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { h.clients += 1; return { tag: "client" }; } }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => h.revalidated.push(p) }));
vi.mock("../approve", () => ({ approveAndSend: h.approveAndSend }));

import { isAdminProof } from "@/lib/calls/admin-proof";
import { approveBalance } from "./approve";

const PARENT = "b0700000-0000-4000-8000-000000000085";

beforeEach(() => {
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.gate = { userId: "a0700000-0000-4000-8000-000000000085", error: null };
  h.clients = 0;
  h.revalidated = [];
  h.approveAndSend.mockReset().mockResolvedValue({ status: "approved", email: "sent" });
});

describe("approveBalance", () => {
  it("approves as the proof's admin, at the server's time, and says the email went", async () => {
    const before = Date.now();
    await expect(approveBalance(PARENT)).resolves.toEqual({ ok: true, email: "sent" });
    const [proof, client, parent, now] = h.approveAndSend.mock.calls[0];
    expect(isAdminProof(proof)).toBe(true);
    expect(client).toEqual({ tag: "client" });
    expect(parent).toBe(PARENT);
    expect(now).toBeInstanceOf(Date);
    expect((now as Date).getTime()).toBeGreaterThanOrEqual(before);
    expect(h.revalidated).toEqual([`/admin/users/${PARENT}/subscription`]);
  });

  it.each(["no_email", "failed"] as const)("approved with email %s → ok with that", async (email) => {
    h.approveAndSend.mockResolvedValue({ status: "approved", email });
    await expect(approveBalance(PARENT)).resolves.toEqual({ ok: true, email });
  });

  it.each(["already", "not_due", "checkins_missing", "hours_missing", "invalid", "error"] as const)("%s → that refusal", async (status) => {
    h.approveAndSend.mockResolvedValue({ status });
    await expect(approveBalance(PARENT)).resolves.toEqual({ ok: false, error: status });
  });

  it("flag off, not an admin, or a bad parent id → refused before any read", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "");
    await expect(approveBalance(PARENT)).resolves.toEqual({ ok: false, error: "balance_disabled" });
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    await expect(approveBalance("nope")).resolves.toEqual({ ok: false, error: "invalid" });
    h.gate = { userId: "", error: "Unauthorized" };
    await expect(approveBalance(PARENT)).resolves.toEqual({ ok: false, error: "not_admin" });
    expect([h.clients, h.approveAndSend.mock.calls.length, h.revalidated.length]).toEqual([0, 0, 0]);
  });
});
