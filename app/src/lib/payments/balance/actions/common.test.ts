/**
 * The bill actions' shared gate (plan 07 R1; ledger + B16): the flag first (no auth call, no client), then the admin,
 * then the parent id and the request, then the body on the service-role client; a throw is `error`, logged by code
 * only; the family's page is revalidated once the body has run, never after a refusal.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const ADMIN = "a0700000-0000-4000-8000-000000000071";
const h = vi.hoisted(() => ({
  gate: { userId: "a0700000-0000-4000-8000-000000000071", error: null as string | null },
  gateCalls: 0,
  clients: 0,
  clientThrows: false,
  revalidated: [] as string[],
  revalidateThrows: false,
}));
vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: async () => {
    h.gateCalls += 1;
    return h.gate;
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    h.clients += 1;
    if (h.clientThrows) throw new Error("no credentials for sarah@gmail.com");
    return { tag: "client" };
  },
}));
vi.mock("next/cache", () => ({
  revalidatePath: (p: string) => {
    if (h.revalidateThrows) throw new Error("revalidate failed");
    h.revalidated.push(p);
  },
}));

import { isAdminProof } from "@/lib/calls/admin-proof";
import { balanceFail, NO_INPUT, runBalanceAction, type BalanceActing } from "./common";

const PARENT = "b0700000-0000-4000-8000-000000000071";
const PANEL_PATH = `/admin/users/${PARENT}/subscription`;
const schema = z.object({ note: z.string().trim().min(1) });

const ok = (seen: BalanceActing[] = []) => async (acting: BalanceActing, input: { note: string }) => {
  seen.push(acting);
  return { ok: true as const, note: input.note };
};

beforeEach(() => {
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.gate = { userId: ADMIN, error: null };
  h.gateCalls = 0;
  h.clients = 0;
  h.clientThrows = false;
  h.revalidated = [];
  h.revalidateThrows = false;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("runBalanceAction — R1 order", () => {
  it.each([undefined, "", "1", "TRUE", "yes"])("flag %s → balance_disabled with no admin check, no client and no revalidate", async (value) => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", value as string);
    const body = vi.fn(ok());
    await expect(runBalanceAction("t", PARENT, { note: "x" }, schema, body)).resolves.toEqual({ ok: false, error: "balance_disabled" });
    expect([h.gateCalls, h.clients, body.mock.calls.length, h.revalidated.length]).toEqual([0, 0, 0, 0]);
  });

  it("no admin → not_admin with no client", async () => {
    h.gate = { userId: "", error: "Unauthorized" };
    const body = vi.fn(ok());
    await expect(runBalanceAction("t", PARENT, { note: "x" }, schema, body)).resolves.toEqual({ ok: false, error: "not_admin" });
    expect([h.gateCalls, h.clients, body.mock.calls.length, h.revalidated.length]).toEqual([1, 0, 0, 0]);
  });

  it.each([
    ["a parent id that isn't a uuid", "not-a-uuid", { note: "x" }],
    ["no parent id", undefined, { note: "x" }],
    ["a request that doesn't fit", PARENT, { note: "   " }],
    ["no request", PARENT, undefined],
  ])("%s → invalid after the admin check, with no client", async (_name, parent, input) => {
    const body = vi.fn(ok());
    await expect(runBalanceAction("t", parent, input, schema, body)).resolves.toEqual({ ok: false, error: "invalid" });
    expect([h.gateCalls, h.clients, body.mock.calls.length, h.revalidated.length]).toEqual([1, 0, 0, 0]);
  });

  it("runs the body with a real proof, the client, the parent and the parsed request, then revalidates the page", async () => {
    const seen: BalanceActing[] = [];
    await expect(runBalanceAction("t", PARENT, { note: "  hello  " }, schema, ok(seen))).resolves.toEqual({ ok: true, note: "hello" });
    expect(seen).toHaveLength(1);
    expect(isAdminProof(seen[0].proof)).toBe(true);
    expect(seen[0].proof.userId).toBe(ADMIN);
    expect(seen[0].admin).toEqual({ tag: "client" });
    expect(seen[0].parentUserId).toBe(PARENT);
    expect(h.revalidated).toEqual([PANEL_PATH]);
  });

  it("passes the body's own refusal through and still revalidates", async () => {
    const body = async () => balanceFail("approved");
    await expect(runBalanceAction("t", PARENT, { note: "x" }, schema, body)).resolves.toEqual({ ok: false, error: "approved" });
    expect(h.revalidated).toEqual([PANEL_PATH]);
  });

  it("a revalidate that throws never replaces the body's answer (a charge already taken stays reported)", async () => {
    h.revalidateThrows = true;
    const got = await runBalanceAction("test", PARENT, { note: "x" }, schema, async () => ({ ok: true as const, status: "paid" }));
    expect(got).toEqual({ ok: true, status: "paid" });
  });

  it("a throw in the body → error, logged by code only, and the page revalidated", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const body = async (): Promise<{ ok: true }> => {
      throw Object.assign(new Error("boom for sarah@gmail.com"), { code: "XX001" });
    };
    await expect(runBalanceAction("charge", PARENT, { note: "x" }, schema, body)).resolves.toEqual({ ok: false, error: "error" });
    expect(h.revalidated).toEqual([PANEL_PATH]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("sarah@gmail.com");
    expect(JSON.stringify(log.mock.calls)).toContain("balance action charge");
  });

  it("a client that can't be made → error, with no body call", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    h.clientThrows = true;
    const body = vi.fn(ok());
    await expect(runBalanceAction("t", PARENT, { note: "x" }, schema, body)).resolves.toEqual({ ok: false, error: "error" });
    expect(body).not.toHaveBeenCalled();
  });

  it("NO_INPUT takes only undefined", async () => {
    const body = vi.fn(async () => ({ ok: true as const }));
    await expect(runBalanceAction("t", PARENT, undefined, NO_INPUT, body)).resolves.toEqual({ ok: true });
    await expect(runBalanceAction("t", PARENT, { extra: 1 }, NO_INPUT, body)).resolves.toEqual({ ok: false, error: "invalid" });
    expect(body).toHaveBeenCalledTimes(1);
  });
});

describe("balanceFail", () => {
  it("is a frozen refusal", () => {
    const refusal = balanceFail("in_flight");
    expect(refusal).toEqual({ ok: false, error: "in_flight" });
    expect(Object.isFrozen(refusal)).toBe(true);
  });
});
