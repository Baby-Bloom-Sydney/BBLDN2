/**
 * `/admin/guarantees` under `ONE_MONTH_GUARANTEE_ENABLED` (plan 08 row `page.tsx`, R14; brief 08 §0.11, §8): the page
 * reads and builds its rows exactly as today, then chooses. On → `OneMonthView` with the same rows. Each off value →
 * today's `GuaranteesClient` with today's props. Not an admin → `notFound()` either way.
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";

const h = vi.hoisted(() => ({ gate: { userId: "a0800000-0000-4000-8000-000000000090", error: null as string | null }, fake: null as unknown as { client: unknown } }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.fake.client }));

import { fakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { GuaranteesClient } from "./GuaranteesClient";
import { OneMonthView } from "./OneMonthView";
import AdminGuaranteesPage from "./page";

const FLAG = "ONE_MONTH_GUARANTEE_ENABLED";
const BAI = "a0800000-0000-4000-8000-000000000090";
const OLIVIA = "b0800000-0000-4000-8000-000000000211";
const EVENTS = [
  {
    id: "b0800000-0000-4000-8000-000000000701", parent_user_id: OLIVIA, promise: "G2", condition_met: true, outcome: "Refund issued",
    paid_out_pence: 94_000, notes: null, recorded_by: BAI, recorded_at: "2027-03-01T12:00:00+00:00",
  },
  {
    id: "b0800000-0000-4000-8000-000000000702", parent_user_id: OLIVIA, promise: "G1", condition_met: true, outcome: "W5 fixture",
    paid_out_pence: 0, notes: "old", recorded_by: BAI, recorded_at: "2026-10-20T12:00:00+00:00",
  },
];
const PROFILES = [
  { user_id: OLIVIA, first_name: "Olivia", last_name: "Hartley", email: "olivia@example.test" },
  { user_id: BAI, first_name: "BAI", last_name: null, email: "admin@example.test" },
];
const ROWS = [
  {
    id: EVENTS[0].id, familyName: "Olivia Hartley", familyEmail: "olivia@example.test", promise: "G2", conditionMet: true, outcome: "Refund issued",
    paidOutPence: 94_000, notes: null, recordedBy: "BAI", recordedAt: EVENTS[0].recorded_at,
  },
  {
    id: EVENTS[1].id, familyName: "Olivia Hartley", familyEmail: "olivia@example.test", promise: "G1", conditionMet: true, outcome: "W5 fixture",
    paidOutPence: 0, notes: "old", recordedBy: "BAI", recordedAt: EVENTS[1].recorded_at,
  },
];

beforeEach(() => {
  h.gate = { userId: BAI, error: null };
  const fake = fakeAdmin({ guarantee_events: EVENTS, user_profiles: PROFILES, nanny_placements: null });
  fake.counts.nanny_placements = 3;
  h.fake = fake;
});
afterEach(() => vi.unstubAllEnvs());

/** The page's one component child: the old form or the new view. */
async function chosen(): Promise<ReactElement<Record<string, unknown>>> {
  const out = (await AdminGuaranteesPage()) as ReactElement<{ children: unknown }>;
  const parts = Children.toArray(out.props.children as never).filter(
    (c): c is ReactElement<Record<string, unknown>> => isValidElement(c) && typeof c.type === "function",
  );
  expect(parts).toHaveLength(1);
  return parts[0];
}

describe("/admin/guarantees — flag on", () => {
  beforeEach(() => vi.stubEnv(FLAG, "true"));

  it("renders OneMonthView with the same rows the old form gets", async () => {
    const view = await chosen();
    expect(view.type).toBe(OneMonthView);
    expect(view.props).toEqual({ rows: ROWS });
  });

  it("not an admin: notFound()", async () => {
    h.gate = { userId: "", error: "not_admin" };
    await expect(AdminGuaranteesPage()).rejects.toThrow("NOT_FOUND");
  });
});

describe.each([
  ["unset", undefined],
  ["empty", ""],
  ["false", "false"],
  ["TRUE", "TRUE"],
  ["1", "1"],
])("/admin/guarantees — flag off (%s)", (_label, value) => {
  beforeEach(() => {
    if (value !== undefined) vi.stubEnv(FLAG, value);
  });

  it("renders today's GuaranteesClient with today's props", async () => {
    const form = await chosen();
    expect(form.type).toBe(GuaranteesClient);
    expect(form.props).toEqual({ rows: ROWS, placementCount: 3 });
  });

  it("not an admin: notFound()", async () => {
    h.gate = { userId: "", error: "not_admin" };
    await expect(AdminGuaranteesPage()).rejects.toThrow("NOT_FOUND");
  });
});
