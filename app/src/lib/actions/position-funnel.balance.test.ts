/**
 * The placement path with brief 07's hook (plan 07 R9, row `first-week.ts`). `_createPlacement` calls `onPlacement`
 * once, after `openDfyAccess` and the parent and nanny cross-references, with its admin client and the new placement's id. Flag off → no bill function is
 * called (today exactly). Flag on → the bill's first-week line is asked for; a store that throws still places.
 * Driven through `confirmPlacement` (Path A), with the same fakes as `position-funnel.placements.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { CONNECTION_STAGE, POSITION_STAGE } from "@/lib/position/constants";

const h = vi.hoisted(() => ({ order: [] as string[], addFirstWeek: vi.fn(), markEstimateSent: vi.fn(), openDfyAccess: vi.fn() }));

let admin: FakeAdmin;
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin.client }));
vi.mock("./parent", () => ({ getParentId: async () => PARENT_ROW }));
vi.mock("./connection", () => ({ getNannyId: vi.fn(), scheduleConnectionTime: vi.fn() }));
vi.mock("./connection-helpers", () => ({ createInboxMessage: vi.fn(), logConnectionEvent: vi.fn() }));
vi.mock("@/lib/email/resend", () => ({ sendEmail: vi.fn(async () => ({ success: true })) }));
vi.mock("@/lib/email/helpers", () => ({ getUserEmailInfo: vi.fn(async () => null) }));
vi.mock("@/lib/email/hire-emails", () => ({ sendHireConfirmationEmails: vi.fn(async () => undefined) }));
vi.mock("@/lib/chat/proactive/action-triggered", () => ({ dispatchActionTriggeredInBackground: vi.fn() }));
vi.mock("@/lib/payments/dfy-access", () => ({ openDfyAccess: h.openDfyAccess }));
vi.mock("@/lib/payments/balance/store", () => ({ addFirstWeek: h.addFirstWeek, markEstimateSent: h.markEstimateSent }));

const PARENT_ROW = vi.hoisted(() => "b0700000-0000-4000-8000-000000000311");
const PARENT = "b0700000-0000-4000-8000-000000000211";
const NANNY = "b0700000-0000-4000-8000-000000000101";
const POSITION = "b0700000-0000-4000-8000-000000000511";
const PLACEMENT = "b0700000-0000-4000-8000-000000000411";
const REQUEST = "b0700000-0000-4000-8000-000000000801";

import { confirmPlacement } from "./position-funnel";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  h.order = [];
  h.openDfyAccess.mockReset().mockImplementation(async () => (h.order.push("dfy_access"), "opened"));
  h.addFirstWeek.mockReset().mockImplementation(async () => (h.order.push("first_week"), { status: "exists", lineId: PLACEMENT }));
  h.markEstimateSent.mockReset();
  admin = fakeAdmin({
    connection_requests: {
      id: REQUEST, parent_id: PARENT_ROW, nanny_id: NANNY, position_id: POSITION,
      connection_stage: CONNECTION_STAGE.OFFERED, fill_initiated_by: "nanny",
    },
    nanny_positions: { id: POSITION, hours_per_week: 25, hourly_rate: 18, start_date: "2027-02-08", stage: POSITION_STAGE.OPEN },
    nanny_placements: { id: PLACEMENT, parent_id: PARENT_ROW, nanny_id: NANNY, position_id: POSITION, start_date: "2027-02-08" },
    parents: { user_id: PARENT },
    nannies: { user_id: "b0700000-0000-4000-8000-000000000901" },
  });
  admin.writeResults.nanny_placements = { id: PLACEMENT };
});
afterEach(() => vi.unstubAllEnvs());

describe("_createPlacement — brief 07's hook", () => {
  it.each([undefined, "false"])("flag %s → placed, no bill function called", async (flag) => {
    if (flag !== undefined) vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", flag);
    expect(await confirmPlacement(REQUEST)).toEqual({ success: true, error: null });
    expect(h.addFirstWeek).not.toHaveBeenCalled();
    expect(h.order).toEqual(["dfy_access"]);
    expect(admin.ops.some((o) => o.table === "nanny_placements" && o.kind === "select")).toBe(false);
  });

  it("flag on → the first-week line is asked for once, after openDfyAccess, for the new placement", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    expect(await confirmPlacement(REQUEST)).toEqual({ success: true, error: null });
    expect(h.order).toEqual(["dfy_access", "first_week"]);
    expect(h.addFirstWeek).toHaveBeenCalledTimes(1);
    expect(h.addFirstWeek).toHaveBeenCalledWith(admin.client, expect.objectContaining({ parentUserId: PARENT, placementId: PLACEMENT }));
    expect(h.openDfyAccess).toHaveBeenCalledWith(admin.client, PLACEMENT);
  });

  it("flag on → the hook runs after the parent and nanny cross-references are written", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    let updatedBefore: string[] = [];
    h.addFirstWeek.mockImplementation(async () => {
      updatedBefore = admin.ops.filter((o) => o.kind === "update").map((o) => o.table);
      return { status: "exists", lineId: PLACEMENT };
    });
    expect(await confirmPlacement(REQUEST)).toEqual({ success: true, error: null });
    expect(updatedBefore).toEqual(expect.arrayContaining(["parents", "nannies"]));
  });

  it("flag on, a store that throws → still placed, the error logged", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    h.addFirstWeek.mockRejectedValue(new Error("db down"));
    expect(await confirmPlacement(REQUEST)).toEqual({ success: true, error: null });
    expect(console.error).toHaveBeenCalled();
    expect(admin.ops.some((o) => o.table === "parents" && o.kind === "update")).toBe(true);
  });
});
