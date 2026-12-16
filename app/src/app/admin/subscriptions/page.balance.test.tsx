/**
 * Brief 07 (plan 07 row B11, B19): with DFY_SAVED_CARD_BALANCE_ENABLED on, /admin/subscriptions says "Check-in due"
 * where it said "Payment due" (the counter, the tab, the chip and a placed family's next event). The rule is the
 * same `isPaymentDue`, so the same families count. Off → "Payment due", exactly as today.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";

const h = vi.hoisted(() => ({ fake: null as unknown as FakeAdmin }));

vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => ({ userId: "admin-1", error: null }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.fake.client }));

import AdminSubscriptionsPage from "./page";

const DAY = 86_400_000;
const YESTERDAY = new Date(Date.now() - DAY).toISOString();
const TOMORROW = new Date(Date.now() + DAY).toISOString();

function sub(id: string, over: Record<string, unknown>) {
  return {
    parent_user_id: id,
    status: "placed",
    trial_started_at: null,
    trial_ends_at: null,
    paid_period_starts_at: null,
    paid_period_ends_at: null,
    past_due_grace_ends_at: null,
    stripe_subscription_id: null,
    stripe_payment_intent_id: null,
    subscription_cycle: 0,
    cancelled_at: null,
    cancellation_reason: null,
    updated_at: YESTERDAY,
    created_at: YESTERDAY,
    family_type: "dfy",
    payment_due_at: YESTERDAY,
    bill_paid_at: null,
    deposit_pence: null,
    deposit_paid_at: null,
    balance_pence: null,
    ...over,
  };
}

const DUE = "11111111-1111-4111-8111-111111111111";
const NOT_YET = "22222222-2222-4222-8222-222222222222";
const PAID = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  h.fake = fakeAdmin({
    parent_subscriptions: [
      sub(DUE, {}),
      sub(NOT_YET, { payment_due_at: TOMORROW }),
      sub(PAID, { bill_paid_at: YESTERDAY }),
    ],
    user_profiles: [
      { user_id: DUE, first_name: "Olivia", last_name: "Chen", email: "olivia@example.com" },
      { user_id: NOT_YET, first_name: "Priya", last_name: "Shah", email: "priya@example.com" },
      { user_id: PAID, first_name: "Emma", last_name: "Jones", email: "emma@example.com" },
    ],
    child_client: [],
    activity_logs: [],
  });
});
afterEach(() => vi.unstubAllEnvs());

/** The counter card whose label is `label`: its label's parent holds the number. */
function counterValue(label: string): string | null {
  const labels = screen.getAllByText(label).filter((el) => el.tagName === "P");
  return labels[0]?.nextElementSibling?.textContent ?? null;
}

describe("/admin/subscriptions — the due label", () => {
  it("switch on: 'Check-in due' on the counter, the tab, the chip and the next event; no 'Payment due'", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    render(await AdminSubscriptionsPage());
    expect(counterValue("Check-in due")).toBe("1");
    expect(within(screen.getByRole("button", { name: /Check-in due/ })).getByText("1")).toBeTruthy();
    const olivia = screen.getByText("Olivia Chen").closest("tr") as HTMLElement;
    expect(within(olivia).getAllByText("Check-in due").length).toBe(2);
    expect(screen.queryByText("Payment due")).toBeNull();
  });

  it("switch on: the same families count — due and unpaid only (not before the date, not once paid)", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    render(await AdminSubscriptionsPage());
    const priya = screen.getByText("Priya Shah").closest("tr") as HTMLElement;
    const emma = screen.getByText("Emma Jones").closest("tr") as HTMLElement;
    expect(within(priya).getAllByText("Check-in due").length).toBe(1);
    expect(within(emma).getAllByText("Check-in due").length).toBe(1);
  });

  it("switch off: 'Payment due' everywhere, as today, with the same count", async () => {
    render(await AdminSubscriptionsPage());
    expect(counterValue("Payment due")).toBe("1");
    expect(within(screen.getByRole("button", { name: /Payment due/ })).getByText("1")).toBeTruthy();
    const olivia = screen.getByText("Olivia Chen").closest("tr") as HTMLElement;
    expect(within(olivia).getAllByText("Payment due").length).toBe(2);
    expect(screen.queryByText("Check-in due")).toBeNull();
  });
});
