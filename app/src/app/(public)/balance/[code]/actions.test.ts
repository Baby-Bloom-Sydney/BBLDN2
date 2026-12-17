/**
 * The family's one public action on `/balance/<code>` (plan 07 row `[code]/actions.ts`; ledger B07 07c C7, + C16).
 * It takes the CODE only, and in this order:
 *  1. the switch (`balanceEnabled()`) → `balance_disabled`, before the admin client or any read;
 *  2. `proveBalanceCode` on EVERY call (never cached) → an unknown or malformed code is `invalid`; a failed proof read
 *     is `try_again`; nothing else runs;
 *  3. only then `payWithSaved` with the proof, the proven bill and a fresh press id per call.
 * No answer carries an id, and a throw anywhere is a closed code.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  clients: 0,
  clientThrows: false,
  proveBalanceCode: vi.fn(),
  payWithSaved: vi.fn(),
  logFailure: vi.fn(),
}));
const ADMIN = { tag: "admin-client" };
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    h.clients += 1;
    if (h.clientThrows) throw new Error("no credentials for sarah@gmail.com");
    return ADMIN;
  },
}));
vi.mock("@/lib/payments/balance/proof", () => ({ proveBalanceCode: h.proveBalanceCode }));
vi.mock("@/lib/payments/balance/pay-saved", () => ({ payWithSaved: h.payWithSaved }));
vi.mock("@/lib/cohorts/db", () => ({ logFailure: h.logFailure }));

import * as actions from "./actions";
import { payWithSavedCard } from "./actions";

const CODE = "Ab0_-".repeat(8) + "xyz";
const PROOF = { kind: "balance_family_proof", parentUserId: "p-1", billId: "b-1" };
const BILL = { billId: "b-1", parentUserId: "p-1", chargeState: "failed", paid: false, duePence: 79000 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeEach(() => {
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.clients = 0;
  h.clientThrows = false;
  h.proveBalanceCode.mockReset().mockResolvedValue({ ok: true, proof: PROOF, bill: BILL });
  h.payWithSaved.mockReset().mockResolvedValue({ kind: "done" });
  h.logFailure.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("the file", () => {
  it("starts with the use-server directive and exports exactly the one action at run time", () => {
    const source = readFileSync(path.join(__dirname, "actions.ts"), "utf8");
    expect(source.trimStart().startsWith('"use server";')).toBe(true);
    expect(Object.keys(actions).sort()).toEqual(["payWithSavedCard"]);
  });
});

describe("payWithSavedCard: the switch", () => {
  it.each([undefined, "", "false", "TRUE", "1"])("switch %s → balance_disabled, with no client, proof or press", async (value) => {
    if (value === undefined) vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", undefined as unknown as string);
    else vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", value);
    await expect(payWithSavedCard(CODE)).resolves.toEqual({ ok: false, error: "balance_disabled" });
    expect(h.clients).toBe(0);
    expect(h.proveBalanceCode).not.toHaveBeenCalled();
    expect(h.payWithSaved).not.toHaveBeenCalled();
  });
});

describe("payWithSavedCard: the code", () => {
  it("proves the code it was given on every call, never caching a proof", async () => {
    await payWithSavedCard(CODE);
    await payWithSavedCard(CODE);
    expect(h.proveBalanceCode).toHaveBeenCalledTimes(2);
    expect(h.proveBalanceCode).toHaveBeenNthCalledWith(1, ADMIN, CODE);
  });

  it("an unknown or malformed code → invalid, with no press", async () => {
    h.proveBalanceCode.mockResolvedValue({ ok: false, status: "invalid" });
    await expect(payWithSavedCard({ not: "a code" })).resolves.toEqual({ ok: false, error: "invalid" });
    expect(h.payWithSaved).not.toHaveBeenCalled();
  });

  it("a failed proof read → try_again, with no press", async () => {
    h.proveBalanceCode.mockResolvedValue({ ok: false, status: "error" });
    await expect(payWithSavedCard(CODE)).resolves.toEqual({ ok: false, error: "try_again" });
    expect(h.payWithSaved).not.toHaveBeenCalled();
  });
});

describe("payWithSavedCard: the press", () => {
  it("presses with the proof, the proven bill and a fresh uuid per call", async () => {
    await payWithSavedCard(CODE);
    await payWithSavedCard(CODE);
    const [first, second] = h.payWithSaved.mock.calls;
    expect(first.slice(0, 3)).toEqual([ADMIN, PROOF, BILL]);
    expect(first[3]).toMatch(UUID);
    expect(second[3]).toMatch(UUID);
    expect(second[3]).not.toBe(first[3]);
  });

  it.each([
    ["done", { ok: true, kind: "done" }],
    ["requires_action", { ok: true, kind: "requires_action" }],
    ["declined", { ok: false, error: "declined" }],
    ["invalid", { ok: false, error: "invalid" }],
    ["try_again", { ok: false, error: "try_again" }],
  ])("the press answers %s → %j, with no id", async (kind, expected) => {
    h.payWithSaved.mockResolvedValue({ kind });
    const result = await payWithSavedCard(CODE);
    expect(result).toEqual(expected);
    expect(JSON.stringify(result)).not.toMatch(/pi_|pm_|cus_|secret|b-1|p-1/);
  });

  it("an answer it doesn't know → try_again", async () => {
    h.payWithSaved.mockResolvedValue({ kind: "something_new" });
    await expect(payWithSavedCard(CODE)).resolves.toEqual({ ok: false, error: "try_again" });
  });
});

describe("payWithSavedCard: a throw", () => {
  it("a client that can't be made → try_again, logged by the action's name only", async () => {
    h.clientThrows = true;
    await expect(payWithSavedCard(CODE)).resolves.toEqual({ ok: false, error: "try_again" });
    expect(h.logFailure).toHaveBeenCalledTimes(1);
    expect(h.logFailure.mock.calls[0][0]).toBe("payWithSavedCard");
  });

  it("a press that throws → try_again", async () => {
    h.payWithSaved.mockRejectedValue(new Error("boom"));
    await expect(payWithSavedCard(CODE)).resolves.toEqual({ ok: false, error: "try_again" });
  });
});
