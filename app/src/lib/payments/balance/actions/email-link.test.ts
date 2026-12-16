/**
 * "Email payment link" and "Resend link" (plan 07 row B1; brief §0.10–0.11; checks 13, 15): R1 order, then the
 * email-link flow; `sent` carries the count, an intent already paid is `paid`, everything else is a refusal.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { userId: "a0700000-0000-4000-8000-000000000087", error: null as string | null },
  clients: 0,
  revalidated: [] as string[],
  emailBillLink: vi.fn(),
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { h.clients += 1; return { tag: "client" }; } }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => h.revalidated.push(p) }));
vi.mock("../email-link", () => ({ emailBillLink: h.emailBillLink }));

import { isAdminProof } from "@/lib/calls/admin-proof";
import { emailBalanceLink } from "./email-link";

const PARENT = "b0700000-0000-4000-8000-000000000087";

beforeEach(() => {
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.gate = { userId: "a0700000-0000-4000-8000-000000000087", error: null };
  h.clients = 0;
  h.revalidated = [];
  h.emailBillLink.mockReset().mockResolvedValue({ status: "sent", count: 2 });
});

describe("emailBalanceLink", () => {
  it("sent → ok with the count, sent as the proof's admin", async () => {
    await expect(emailBalanceLink(PARENT)).resolves.toEqual({ ok: true, status: "sent", count: 2 });
    const [proof, client, parent] = h.emailBillLink.mock.calls[0];
    expect(isAdminProof(proof)).toBe(true);
    expect(client).toEqual({ tag: "client" });
    expect(parent).toBe(PARENT);
    expect(h.revalidated).toEqual([`/admin/users/${PARENT}/subscription`]);
  });

  it("an intent already paid → ok paid", async () => {
    h.emailBillLink.mockResolvedValue({ status: "paid" });
    await expect(emailBalanceLink(PARENT)).resolves.toEqual({ ok: true, status: "paid" });
  });

  it.each(["no_email", "email_failed", "code_changed", "not_counted", "mismatch", "in_flight", "already", "nothing_due", "not_approved", "invalid", "error"] as const)(
    "%s → that refusal",
    async (status) => {
      h.emailBillLink.mockResolvedValue({ status });
      await expect(emailBalanceLink(PARENT)).resolves.toEqual({ ok: false, error: status });
    },
  );

  it("flag off or not an admin → refused with no email", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "");
    await expect(emailBalanceLink(PARENT)).resolves.toEqual({ ok: false, error: "balance_disabled" });
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    h.gate = { userId: "", error: "Unauthorized" };
    await expect(emailBalanceLink(PARENT)).resolves.toEqual({ ok: false, error: "not_admin" });
    expect([h.clients, h.emailBillLink.mock.calls.length]).toEqual([0, 0]);
  });
});
