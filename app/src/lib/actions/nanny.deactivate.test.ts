/**
 * FIXES F-3 (BUILD-ORDER.md, BAI 2026-12-18 "fix all now"): closing a nanny account writes an audit row the
 * activity_logs CHECK accepts — `action_type` / `action_details`, `profile_deactivated` — as F-2 does for parents.
 * A refused audit row doesn't fail the close.
 *
 * BB-wave2-231126/f3, 2026-12-18.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAdmin, writesTo, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";

const CALLER_ID = "f3000000-0000-4000-8000-000000000001";

let admin: FakeAdmin;
const signOutMock = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/ai/client", () => ({ openai: {} }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: CALLER_ID } }, error: null }),
      signOut: () => signOutMock(),
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin.client }));

beforeEach(() => {
  vi.resetModules();
  signOutMock.mockReset();
  admin = fakeAdmin();
});

async function closeAccount() {
  const { deactivateNannyAccount } = await import("./nanny");
  return deactivateNannyAccount();
}

describe("deactivateNannyAccount — F-3: the closure is audited", () => {
  it("writes action_type profile_deactivated with action_details, as the CHECK allows", async () => {
    const result = await closeAccount();
    expect(result).toEqual({ success: true, error: null });
    const [log] = writesTo(admin, "activity_logs");
    expect(log?.kind).toBe("insert");
    expect(log?.payload).toEqual({
      user_id: CALLER_ID,
      action_type: "profile_deactivated",
      action_details: { deactivated_by: "user", role: "nanny" },
    });
    expect(signOutMock).toHaveBeenCalledTimes(1);
  });

  it("still closes the account and signs her out when the audit row is refused", async () => {
    admin.writeErrors.activity_logs = { message: "violates check constraint", code: "23514" };
    const result = await closeAccount();
    expect(result).toEqual({ success: true, error: null });
    const [close] = writesTo(admin, "nannies");
    expect(close?.payload).toMatchObject({ status: "deactivated" });
    expect(close?.filters).toContainEqual(["eq", "user_id", CALLER_ID]);
    expect(signOutMock).toHaveBeenCalledTimes(1);
  });
});
