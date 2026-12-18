/**
 * `OneMonthLedger` (plan 08 row `OneMonthLedger.tsx`; brief 08 §0.2, §0.4–§0.6; wording §5d "Ledger"): today's table
 * look with the one-month columns. Money back shows its refund state from stored refunds; old G1/G3/G4 rows show
 * "(retired)"; a failed money read is red in that row and never a zero figure. BB-wave2-231126/b08, 2026-12-18.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { OneMonthLedger, type LedgerRefund } from "./OneMonthLedger";
import type { GuaranteeListRow } from "./types";

const ID = (n: number) => `b0800000-0000-4000-8000-00000000070${n}`;
const MAR_1 = "2027-03-01T12:00:00.000Z";

const row = (n: number, over: Partial<GuaranteeListRow> = {}): GuaranteeListRow => ({
  id: ID(n), familyName: "Olivia Hartley", familyEmail: "olivia@example.test", promise: "G2", conditionMet: true,
  outcome: "Refund issued in Stripe", paidOutPence: 94_000, notes: "Not the right fit", recordedBy: "BAI", recordedAt: MAR_1,
  ...over,
});

afterEach(cleanup);

const show = (rows: GuaranteeListRow[], refunds: Record<string, LedgerRefund> = {}) => render(<OneMonthLedger rows={rows} refunds={refunds} />);
const bodyRows = () => within(screen.getByRole("table", { name: "Guarantees, newest first" })).getAllByRole("row").slice(1);
const cells = (i: number) => within(bodyRows()[i] as HTMLElement).getAllByRole("cell").map((c) => c.textContent);

describe("OneMonthLedger", () => {
  it("has the one-month columns", () => {
    show([row(1)], { [ID(1)]: { refundedPence: 0, stillToRefundPence: 94_000, latestAt: null, sources: [] } });
    const head = within(screen.getByRole("table", { name: "Guarantees, newest first" })).getAllByRole("columnheader").map((c) => c.textContent);
    expect(head).toEqual(["Family", "Choice", "Condition", "Outcome", "Amount", "Refunded", "Recorded"]);
  });

  it("money back: the refund to issue and each refund state", () => {
    show([row(1), row(2), row(3)], {
      [ID(1)]: { refundedPence: 94_000, stillToRefundPence: 0, latestAt: MAR_1, sources: ["stripe"] },
      [ID(2)]: { refundedPence: 15_000, stillToRefundPence: 79_000, latestAt: MAR_1, sources: ["stripe"] },
      [ID(3)]: { refundedPence: 0, stillToRefundPence: 94_000, latestAt: null, sources: [] },
    });
    expect(cells(0)).toEqual([
      "Olivia Hartleyolivia@example.test", "One-month guarantee: money back", "Met", "Refund issued in StripeNot the right fit",
      "Refund to issue £940.00", "Refunded £940.00 (from Stripe) · 1 Mar 2027", "BAI · 1 Mar 2027",
    ]);
    expect(cells(1)[5]).toBe("Refunded £150.00 (from Stripe) · 1 Mar 2027£790.00 still to refund");
    expect(within(bodyRows()[1] as HTMLElement).getByText("£790.00 still to refund").className).toContain("text-amber-700");
    expect(cells(2)[5]).toBe("Not refunded yet");
  });

  it("we keep looking: no amount, nothing refunded", () => {
    show([row(1, { promise: "G5", paidOutPence: 0, conditionMet: false, notes: null, outcome: "Second shortlist sent" })]);
    expect(cells(0)).toEqual([
      "Olivia Hartleyolivia@example.test", "We keep looking", "Not met", "Second shortlist sent", "—", "—", "BAI · 1 Mar 2027",
    ]);
  });

  it("old G1, G3 and G4 rows: (retired) and what they paid out", () => {
    show([row(1, { promise: "G1", paidOutPence: 0 }), row(2, { promise: "G3", paidOutPence: 0 }), row(3, { promise: "G4", paidOutPence: 0 })]);
    expect([cells(0)[1], cells(1)[1], cells(2)[1]]).toEqual(["G1 (retired)", "G3 (retired)", "G4 (retired)"]);
    expect([cells(0)[4], cells(0)[5]]).toEqual(["Paid out £0.00", "—"]);
  });

  it("a family with no name or email keeps today's placeholders", () => {
    show([row(1, { familyName: "", familyEmail: null, promise: "G5", paidOutPence: 0 })]);
    expect(cells(0)[0]).toBe("(no name)no email");
  });

  it("money not read for a money-back row: red in that row, never a zero figure", () => {
    show([row(1), row(2)], { [ID(1)]: "failed" });
    for (const i of [0, 1]) {
      const refunded = within(bodyRows()[i] as HTMLElement).getByText("Could not read payments — try again");
      expect(refunded.className).toContain("text-red-700");
    }
    expect(cells(0)[5]).not.toContain("£");
  });

  it("empty", () => {
    show([]);
    expect(screen.getByText("No guarantees recorded yet.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
