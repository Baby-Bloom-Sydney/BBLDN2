/**
 * "Close bill at £0" (plan 07 row B1; brief §0.12; check 16): R1 order, then `bill_close` only — no Stripe client is
 * made or called; the amount owed back is passed back for the panel; SQL's refusals pass through.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { userId: "a0700000-0000-4000-8000-000000000088", error: null as string | null },
  clients: 0,
  stripeClients: 0,
  revalidated: [] as string[],
  closeBill: vi.fn(),
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { h.clients += 1; return { tag: "client" }; } }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => h.revalidated.push(p) }));
vi.mock("@/lib/stripe/client", () => ({ getStripeClient: () => { h.stripeClients += 1; throw new Error("no Stripe here"); } }));
vi.mock("../store", () => ({ closeBill: h.closeBill }));

import { isAdminProof } from "@/lib/calls/admin-proof";
import { closeBalanceAtZero } from "./close-zero";

const PARENT = "b0700000-0000-4000-8000-000000000088";

beforeEach(() => {
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.gate = { userId: "a0700000-0000-4000-8000-000000000088", error: null };
  h.clients = 0;
  h.stripeClients = 0;
  h.revalidated = [];
  h.closeBill.mockReset().mockResolvedValue({ status: "closed", owedBackPence: 0 });
});

describe("closeBalanceAtZero", () => {
  it("closes as the proof's admin with no Stripe client", async () => {
    await expect(closeBalanceAtZero(PARENT)).resolves.toEqual({ ok: true, owedBackPence: 0 });
    const [proof, client, parent] = h.closeBill.mock.calls[0];
    expect(isAdminProof(proof)).toBe(true);
    expect(client).toEqual({ tag: "client" });
    expect(parent).toBe(PARENT);
    expect(h.stripeClients).toBe(0);
    expect(h.revalidated).toEqual([`/admin/users/${PARENT}/subscription`]);
  });

  it("money owed back → closed, with the amount for the panel", async () => {
    h.closeBill.mockResolvedValue({ status: "closed", owedBackPence: 15_000 });
    await expect(closeBalanceAtZero(PARENT)).resolves.toEqual({ ok: true, owedBackPence: 15_000 });
  });

  it.each(["already", "not_approved", "not_zero", "invalid", "error"] as const)("SQL %s → that refusal", async (status) => {
    h.closeBill.mockResolvedValue({ status });
    await expect(closeBalanceAtZero(PARENT)).resolves.toEqual({ ok: false, error: status });
  });

  it("flag off or not an admin → refused before any read", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "");
    await expect(closeBalanceAtZero(PARENT)).resolves.toEqual({ ok: false, error: "balance_disabled" });
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    h.gate = { userId: "", error: "Unauthorized" };
    await expect(closeBalanceAtZero(PARENT)).resolves.toEqual({ ok: false, error: "not_admin" });
    expect([h.clients, h.closeBill.mock.calls.length]).toEqual([0, 0]);
  });
});
