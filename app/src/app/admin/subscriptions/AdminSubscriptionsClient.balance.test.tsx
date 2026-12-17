/**
 * Brief 07 (plan 07 row B11, B19): with the balance switch on, the page hands the list the "Check-in due" label;
 * the filter tab and the row chip use it. The same rows count and the same rows are listed (`row.paymentDue`, from
 * `isPaymentDue`). With no label given, the list reads "Payment due", as today.
 */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminSubscriptionsClient } from "./AdminSubscriptionsClient";
import type { AdminSubscriptionRow } from "./types";

const YESTERDAY = new Date(Date.now() - 86_400_000).toISOString();

function row(over: Partial<AdminSubscriptionRow>): AdminSubscriptionRow {
  return {
    parentUserId: "11111111-1111-4111-8111-111111111111",
    fullName: "Olivia Chen",
    email: "olivia@example.com",
    status: "placed",
    familyType: "dfy",
    paymentDue: true,
    plan: "none",
    tenureDays: 10,
    subscriberSinceIso: null,
    cumulativeSpendPence: 0,
    cycle: 0,
    nextEventIso: YESTERDAY,
    nextEventLabel: "Check-in due",
    failedPayments: 0,
    hasNanny: true,
    cancellationReason: null,
    updatedAtIso: YESTERDAY,
    ...over,
  };
}

const ROWS = [
  row({}),
  row({
    parentUserId: "22222222-2222-4222-8222-222222222222",
    fullName: "Sam Lee",
    email: "sam@example.com",
    status: "active_monthly",
    familyType: "self_serve",
    paymentDue: false,
    plan: "monthly",
    nextEventLabel: "Next renewal",
  }),
];

describe("AdminSubscriptionsClient — the due label", () => {
  it("with 'Check-in due' given: the tab and the chip read it, and no 'Payment due' is shown", () => {
    render(<AdminSubscriptionsClient rows={ROWS} needsAttentionCount={1} paymentDueCount={1} dueLabel="Check-in due" />);
    const tab = screen.getByRole("button", { name: /Check-in due/ });
    expect(within(tab).getByText("1")).toBeTruthy();
    const olivia = screen.getByText("Olivia Chen").closest("tr") as HTMLElement;
    expect(within(olivia).getAllByText("Check-in due").length).toBe(2);
    expect(screen.queryByText("Payment due")).toBeNull();
  });

  it("the 'Check-in due' tab lists the same rows as before: the due family only", async () => {
    render(<AdminSubscriptionsClient rows={ROWS} needsAttentionCount={1} paymentDueCount={1} dueLabel="Check-in due" />);
    await userEvent.click(screen.getByRole("button", { name: /Check-in due/ }));
    expect(screen.getByText("Olivia Chen")).toBeTruthy();
    expect(screen.queryByText("Sam Lee")).toBeNull();
  });

  it("with no label given: 'Payment due', as today", () => {
    render(<AdminSubscriptionsClient rows={ROWS} needsAttentionCount={1} paymentDueCount={1} />);
    const tab = screen.getByRole("button", { name: /Payment due/ });
    expect(within(tab).getByText("1")).toBeTruthy();
    const olivia = screen.getByText("Olivia Chen").closest("tr") as HTMLElement;
    expect(within(olivia).getByText("Payment due")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Check-in due/ })).toBeNull();
  });
});
