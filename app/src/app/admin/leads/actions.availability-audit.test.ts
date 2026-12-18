// @vitest-environment node
/**
 * FIXES F-4 (BUILD-ORDER.md, BAI 2026-12-18 "fix all now"): an admin's edit to a nanny's availability writes an audit
 * row the activity_logs CHECK accepts — `action_type` / `action_details`, `nanny_availability_updated` (the admin is
 * the `operator` in the details). A refused audit row is logged and doesn't fail the save.
 *
 * BB-wave2-231126/f4, 2026-12-18.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { fakeAdmin, writesTo, type FakeAdmin, type Op } from "@/lib/payments/fake-admin.test-util";

const ADMIN_USER = "f4000000-0000-4000-8000-000000000001";
const NANNY_USER = "f4000000-0000-4000-8000-000000000002";
const NANNY_ROW = "f4000000-0000-4000-8000-000000000102";

const h = vi.hoisted(() => ({ email: vi.fn() }));
let admin: FakeAdmin;
let consoleError: MockInstance<typeof console.error>;

vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => ({ userId: ADMIN_USER, error: null }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin.client }));
vi.mock("@/lib/email/resend", () => ({ sendEmail: h.email }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { updateNannyAvailability } from "./actions";

const PREVIOUS = { days_available: ["Monday"], schedule: { monday: ["Morning (6am-10am)"] } };
const INPUT = {
  nanny_user_id: NANNY_USER,
  available_days: ["Tuesday"],
  schedule: { tuesday: ["Midday (10am-2pm)"] },
};

const profileFor = (op: Op) =>
  op.filters.some(([, col, val]) => col === "user_id" && val === ADMIN_USER)
    ? { first_name: "Ada", last_name: "Admin", email: "admin@example.test" }
    : { first_name: "Nia", last_name: null, email: "nanny@example.test" };

beforeEach(() => {
  h.email.mockReset();
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  admin = fakeAdmin({ user_profiles: profileFor, nannies: { id: NANNY_ROW }, nanny_availability: PREVIOUS });
});

afterEach(() => {
  consoleError.mockRestore();
});

describe("updateNannyAvailability — F-4: the admin's edit is audited", () => {
  it("writes action_type nanny_availability_updated with action_details, as the CHECK allows", async () => {
    const result = await updateNannyAvailability(INPUT);
    expect(result).toEqual({ success: true, data: undefined });
    const [log] = writesTo(admin, "activity_logs");
    expect(log?.kind).toBe("insert");
    expect(log?.payload).toEqual({
      user_id: NANNY_USER,
      action_type: "nanny_availability_updated",
      action_details: {
        operator: "Ada Admin",
        before: PREVIOUS,
        after: { days_available: INPUT.available_days, schedule: INPUT.schedule },
      },
    });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("logs a refused audit row and still saves the schedule and emails the nanny", async () => {
    const refusal = { message: "violates check constraint", code: "23514" };
    admin.writeErrors.activity_logs = refusal;
    const result = await updateNannyAvailability(INPUT);
    expect(result).toEqual({ success: true, data: undefined });
    const [save] = writesTo(admin, "nanny_availability");
    expect(save?.kind).toBe("upsert");
    expect(save?.payload).toEqual({ nanny_id: NANNY_ROW, days_available: INPUT.available_days, schedule: INPUT.schedule });
    expect(h.email).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith("[leads:updateNannyAvailability] audit log failed:", refusal);
  });
});
