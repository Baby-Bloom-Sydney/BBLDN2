/**
 * "Charge £X to saved card" (plan 07 row B1, R4–R7; brief §0.9–0.10; checks 10–13, 21): R1 order, then the charge
 * flow with the proof and the client; each of its answers maps to what the panel shows.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { userId: "a0700000-0000-4000-8000-000000000086", error: null as string | null },
  clients: 0,
  revalidated: [] as string[],
  chargeBill: vi.fn(),
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { h.clients += 1; return { tag: "client" }; } }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => h.revalidated.push(p) }));
vi.mock("../charge", () => ({ chargeBill: h.chargeBill }));

import { isAdminProof } from "@/lib/calls/admin-proof";
import { chargeBalance } from "./charge";

const PARENT = "b0700000-0000-4000-8000-000000000086";

beforeEach(() => {
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.gate = { userId: "a0700000-0000-4000-8000-000000000086", error: null };
  h.clients = 0;
  h.revalidated = [];
  h.chargeBill.mockReset().mockResolvedValue({ status: "paid", pence: 79_000 });
});

describe("chargeBalance", () => {
  it("paid → ok paid with the pence, charged as the proof's admin", async () => {
    await expect(chargeBalance(PARENT)).resolves.toEqual({ ok: true, status: "paid", pence: 79_000 });
    const [proof, client, parent] = h.chargeBill.mock.calls[0];
    expect(isAdminProof(proof)).toBe(true);
    expect(client).toEqual({ tag: "client" });
    expect(parent).toBe(PARENT);
    expect(h.revalidated).toEqual([`/admin/users/${PARENT}/subscription`]);
  });

  it("failed → ok failed with the reason and the email's answer", async () => {
    h.chargeBill.mockResolvedValue({ status: "failed", reason: "authentication_required", link: { status: "sent", count: 1 } });
    await expect(chargeBalance(PARENT)).resolves.toEqual({ ok: true, status: "failed", reason: "authentication_required", email: "sent" });
  });

  it("processing → ok processing", async () => {
    h.chargeBill.mockResolvedValue({ status: "processing" });
    await expect(chargeBalance(PARENT)).resolves.toEqual({ ok: true, status: "processing" });
  });

  it.each(["try_again", "not_recorded", "mismatch", "in_flight", "already", "no_card", "nothing_due", "not_approved", "invalid", "error"] as const)(
    "%s → that refusal",
    async (status) => {
      h.chargeBill.mockResolvedValue({ status });
      await expect(chargeBalance(PARENT)).resolves.toEqual({ ok: false, error: status });
    },
  );

  it("flag off or not an admin → refused with no charge", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "");
    await expect(chargeBalance(PARENT)).resolves.toEqual({ ok: false, error: "balance_disabled" });
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    h.gate = { userId: "", error: "Unauthorized" };
    await expect(chargeBalance(PARENT)).resolves.toEqual({ ok: false, error: "not_admin" });
    expect([h.clients, h.chargeBill.mock.calls.length]).toEqual([0, 0]);
  });

  it("a throw in the flow → error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.chargeBill.mockRejectedValue(new Error("down"));
    await expect(chargeBalance(PARENT)).resolves.toEqual({ ok: false, error: "error" });
  });
});
