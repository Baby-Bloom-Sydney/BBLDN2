/**
 * `findOneMonthFamily` (plan 08 row `one-month-actions.ts`, R1, R13; brief 08 §3 Admin 1–2):
 * - Order: the flag (off → `one_month_guarantee_disabled`), then the admin proof (none → `not_authorized`), then
 *   today's exact-email lookup (`findGuaranteeFamily`, reused as is), then the panel read for the id the server found.
 *   A refusal reads nothing.
 * - Found: the family and the panel, each part ok or failed on its own, passed through untouched.
 * - A panel read that throws: `lookup_failed`, logged by code only.
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ proveAdmin: vi.fn(), findGuaranteeFamily: vi.fn(), readFamilyPanel: vi.fn(), client: { tag: "admin-client" } }));
vi.mock("@/lib/calls/admin-proof", async (original) => ({ ...(await original<typeof import("@/lib/calls/admin-proof")>()), proveAdmin: h.proveAdmin }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.client }));
vi.mock("@/lib/guarantees/read-panel", () => ({ readFamilyPanel: h.readFamilyPanel }));
vi.mock("./actions", () => ({ findGuaranteeFamily: h.findGuaranteeFamily }));

import type { FamilyPanel } from "@/lib/guarantees/read-panel";
import type { GuaranteeFamily } from "./actions";
import { findOneMonthFamily } from "./one-month-actions";

const FLAG = "ONE_MONTH_GUARANTEE_ENABLED";
const OLIVIA = "b0800000-0000-4000-8000-000000000211";
const EMAIL = "olivia@example.test";
const PROOF = { kind: "admin_proof", userId: "a0800000-0000-4000-8000-000000000090" };
const FAMILY: GuaranteeFamily = {
  parentUserId: OLIVIA, name: "Olivia Hartley", email: EMAIL, placedAt: "2027-02-08T00:00:00.000Z",
  satisfactionWindowEndsAt: "2027-03-10T00:00:00.000Z", g2Window: "open", recorded: [],
};
const PANEL = {
  parentUserId: OLIVIA, money: { ok: false }, links: { mode: "test", deposit: null, balance: null },
  month: { ok: true, value: { status: "not_started" } }, confirmed: { ok: false }, access: { ok: true, value: true },
  evidence: { ok: false }, moneyBack: { ok: true, value: null },
} as unknown as FamilyPanel;

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv(FLAG, "true");
  h.proveAdmin.mockReset().mockResolvedValue(PROOF);
  h.findGuaranteeFamily.mockReset().mockResolvedValue({ ok: true, family: FAMILY });
  h.readFamilyPanel.mockReset().mockResolvedValue(PANEL);
});
afterEach(() => {
  vi.unstubAllEnvs();
  log.mockRestore();
});

const nothingRead = () => {
  expect(h.findGuaranteeFamily).not.toHaveBeenCalled();
  expect(h.readFamilyPanel).not.toHaveBeenCalled();
};

describe.each([
  ["unset", undefined],
  ["empty", ""],
  ["false", "false"],
  ["TRUE", "TRUE"],
  ["1", "1"],
])("flag off (%s)", (_label, value) => {
  it("refuses before the admin check, reading nothing", async () => {
    vi.unstubAllEnvs();
    if (value !== undefined) vi.stubEnv(FLAG, value);
    expect(await findOneMonthFamily(EMAIL)).toEqual({ ok: false, error: "one_month_guarantee_disabled" });
    expect(h.proveAdmin).not.toHaveBeenCalled();
    nothingRead();
  });
});

describe("flag on", () => {
  it("not an admin: not_authorized, nothing read", async () => {
    h.proveAdmin.mockResolvedValueOnce(null);
    expect(await findOneMonthFamily(EMAIL)).toEqual({ ok: false, error: "not_authorized" });
    nothingRead();
  });

  it.each(["invalid_email", "not_found", "ambiguous", "not_a_family", "lookup_failed", "not_authorized"])(
    "today's lookup refusal %s passes through, and no panel is read",
    async (error) => {
      h.findGuaranteeFamily.mockResolvedValueOnce({ ok: false, error });
      expect(await findOneMonthFamily(EMAIL)).toEqual({ ok: false, error });
      expect(h.findGuaranteeFamily).toHaveBeenCalledWith(EMAIL);
      expect(h.readFamilyPanel).not.toHaveBeenCalled();
    },
  );

  it("found: the family, and the panel read for the id the server found", async () => {
    expect(await findOneMonthFamily(EMAIL)).toEqual({ ok: true, family: FAMILY, panel: PANEL });
    expect(h.readFamilyPanel).toHaveBeenCalledWith(PROOF, h.client, OLIVIA);
  });

  it("a part's failure is kept apart: the panel comes back as read", async () => {
    const result = await findOneMonthFamily(EMAIL);
    expect(result.ok && result.panel.money).toEqual({ ok: false });
    expect(result.ok && result.panel.access).toEqual({ ok: true, value: true });
  });

  it("a panel read that throws: lookup_failed, logged by code only", async () => {
    h.readFamilyPanel.mockRejectedValueOnce(new TypeError(`bad id for ${EMAIL}`));
    expect(await findOneMonthFamily(EMAIL)).toEqual({ ok: false, error: "lookup_failed" });
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain(EMAIL);
  });
});
