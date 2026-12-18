/**
 * `one-month-copy.ts` (plan 08 row `one-month-copy.ts`, §5d): every line of the one-month screen, pinned word for
 * word. Money through `formatPence`, dates through `formatDay`. The six lookup messages are today's, word for word.
 * No line says "tracking". BB-wave2-231126/b08, 2026-12-18.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  FORM_COPY,
  GOODWILL_COPY,
  LEDGER_COPY,
  PANEL_COPY,
  accessLine,
  amountCell,
  balanceLine,
  billLinkLabel,
  confirmedLine,
  depositLine,
  depositRefundedLine,
  errorText,
  evidenceLine,
  familyPageHref,
  feePaidLine,
  monthClosedLine,
  monthLine,
  moneyBackRecordedLine,
  owedBackLine,
  recordedCell,
  refundStateLines,
  refundedSoFarLine,
  truncatedNote,
} from "./one-month-copy";

const OLIVIA = "b0800000-0000-4000-8000-000000000211";
const FEB_3 = "2027-02-03T10:00:00.000Z";
const FEB_8 = "2027-02-08T00:00:00.000Z";
const FEB_15 = "2027-02-15T11:00:00.000Z";
const FEB_20 = "2027-02-20T09:00:00.000Z";
const MAR_1 = "2027-03-01T12:00:00.000Z";
const MAR_10 = "2027-03-10T00:00:00.000Z";

describe("the family panel", () => {
  it("deposit by card, by bank transfer, none", () => {
    expect(depositLine({ status: "paid", pence: 15_000, paidAt: FEB_3, method: "card" })).toBe("Deposit £150.00 paid 3 Feb 2027");
    expect(depositLine({ status: "paid", pence: 15_000, paidAt: FEB_3, method: null })).toBe("Deposit £150.00 paid 3 Feb 2027");
    expect(depositLine({ status: "paid", pence: 15_000, paidAt: FEB_3, method: "bank_transfer" })).toBe("Deposit £150.00 paid by bank transfer 3 Feb 2027");
    expect(depositLine({ status: "not_paid" })).toBe("Deposit not paid");
  });

  it("balance paid, closed at nothing, not yet", () => {
    expect(balanceLine({ status: "paid", pence: 79_000, paidAt: FEB_15 })).toBe("Balance £790.00 paid 15 Feb 2027");
    expect(balanceLine({ status: "closed", pence: 0, closedAt: FEB_15 })).toBe("Balance £0.00 — bill closed 15 Feb 2027");
    expect(balanceLine({ status: "not_paid" })).toBe("Balance not paid yet");
  });

  it("refunds so far, then the fee actually paid", () => {
    expect(refundedSoFarLine(0)).toBe("Refunded so far £0.00");
    expect(feePaidLine(94_000)).toBe("Fee actually paid £940.00");
  });

  it("the confirmed nanny, or none", () => {
    expect(confirmedLine({ nannyName: "Sophie Taylor", approvedAt: FEB_15 })).toBe("Confirmed nanny: Sophie Taylor · 15 Feb 2027");
    expect(confirmedLine(null)).toBe("No nanny confirmed yet.");
    expect(PANEL_COPY.confirmedHint).toBe("A later nanny's first week is not covered.");
  });

  it("the month: open, closed, not started", () => {
    expect(monthLine({ status: "open", startAt: FEB_8, endsAt: MAR_10 })).toBe("Guarantee month: 8 Feb 2027 – 10 Mar 2027 (open)");
    expect(monthLine({ status: "closed", startAt: FEB_8, endsAt: MAR_10 })).toBe("Guarantee month: 8 Feb 2027 – 10 Mar 2027 (closed)");
    expect(monthLine({ status: "not_started" })).toBe("Guarantee month: not started");
    expect(monthLine({ status: "unknown", startAt: FEB_8, endsAt: null })).toBe("Guarantee month: not started");
    expect(PANEL_COPY.monthHint).toBe("30 days from the chosen nanny's first day.");
    expect(monthClosedLine(MAR_10)).toBe("Closed on 10 Mar 2027. You can still record a choice.");
  });

  it("app access", () => {
    expect(accessLine(true)).toBe("App access: on");
    expect(accessLine(false)).toBe("App access: off");
    expect(PANEL_COPY.accessHint).toBe("A refund does not change it.");
  });

  it("evidence from the nanny's invoices", () => {
    expect(evidenceLine({ nannyName: "Sophie Taylor", latest: { weekStart: "2027-02-22", hours: 30 } })).toBe(
      "Sophie Taylor's invoices: the last one is for w/c 22 Feb 2027, 30 h",
    );
    expect(evidenceLine({ nannyName: "Sophie Taylor", latest: null })).toBe("Sophie Taylor's invoices: no invoices");
    expect(PANEL_COPY.evidenceFailed).toBe("Couldn't read the invoices");
  });

  it("once per family", () => {
    expect(PANEL_COPY.onceOnly).toBe("Money back can be recorded once per family.");
    expect(moneyBackRecordedLine(MAR_1)).toBe("Money back was recorded on 1 Mar 2027. It is once per family.");
  });

  it("not done-for-you, the read failure, the Stripe links, a bank-transfer deposit", () => {
    expect(PANEL_COPY.notDfy).toBe("This account has no done-for-you plan. You can still record money back.");
    expect(PANEL_COPY.readFailed).toBe("Could not read payments — try again");
    expect(PANEL_COPY.readFailedHint).toBe('Money back needs the payments. You can still record "we keep looking".');
    expect(PANEL_COPY.depositLink).toBe("Open the deposit payment in Stripe");
    expect(PANEL_COPY.balanceLink).toBe("Open the balance payment in Stripe");
    expect(PANEL_COPY.linksOff).toBe("Stripe links are off: the payment mode is not set.");
    expect(PANEL_COPY.bankDeposit).toBe("Paid by bank transfer — refund by bank transfer, then record it on the family's page");
    expect(PANEL_COPY.familyPageLink).toBe("Open the family's page");
    expect(familyPageHref(OLIVIA)).toBe(`/admin/users/${OLIVIA}/subscription`);
  });

  it("owed back, open and refunded; the deposit refunded", () => {
    expect(owedBackLine({ pence: 15_000, refundedAt: null })).toBe("£150.00 owed back — refund by hand");
    expect(owedBackLine({ pence: 15_000, refundedAt: FEB_20 })).toBe("£150.00 owed back — refunded 20 Feb 2027");
    expect(depositRefundedLine({ pence: 15_000, at: FEB_20 })).toBe("Deposit refunded £150.00 · 20 Feb 2027");
  });

  it("a money-back row's refund state: refunded with its source, still to refund in amber, not refunded yet", () => {
    expect(refundStateLines({ refundedPence: 94_000, stillToRefundPence: 0, latestAt: MAR_1, sources: ["stripe"] })).toEqual([
      { tone: "plain", text: "Refunded £940.00 (from Stripe) · 1 Mar 2027" },
    ]);
    expect(refundStateLines({ refundedPence: 15_000, stillToRefundPence: 79_000, latestAt: MAR_1, sources: ["stripe"] })).toEqual([
      { tone: "plain", text: "Refunded £150.00 (from Stripe) · 1 Mar 2027" },
      { tone: "amber", text: "£790.00 still to refund" },
    ]);
    expect(refundStateLines({ refundedPence: 15_000, stillToRefundPence: 0, latestAt: FEB_20, sources: ["bank_transfer"] })[0]?.text).toBe(
      "Refunded £150.00 (by bank transfer) · 20 Feb 2027",
    );
    expect(refundStateLines({ refundedPence: 94_000, stillToRefundPence: 0, latestAt: MAR_1, sources: ["stripe", "bank_transfer"] })[0]?.text).toBe(
      "Refunded £940.00 (from Stripe and by bank transfer) · 1 Mar 2027",
    );
    expect(refundStateLines({ refundedPence: 0, stillToRefundPence: 94_000, latestAt: null, sources: [] })).toEqual([
      { tone: "plain", text: "Not refunded yet" },
    ]);
  });
});

describe("the form", () => {
  it("keeps today's words and adds the two choices, the refund and the condition hint", () => {
    expect(FORM_COPY).toEqual({
      heading: "Record a guarantee",
      email: "Family email",
      find: "Find",
      choice: "The family's choice",
      choices: {
        G2: "One-month guarantee: money back — refund of the fee paid; the family keeps the app",
        G5: "We keep looking — we keep working with you",
      },
      refund: "Refund to issue (£)",
      refundHint: "Pre-filled with the fee actually paid. Refund it in Stripe — this only records it.",
      condition: "Condition met",
      conditionHint: "For information only. Claims are accepted either way.",
      outcome: "Outcome — what was done",
      notes: "Notes",
      record: "Record",
      recorded: "Recorded.",
    });
  });
});

describe("refusals", () => {
  it("the one-month lines", () => {
    expect(errorText("already_recorded")).toBe("This promise is already recorded for this family. Money back is once per family.");
    expect(errorText("promise_retired")).toBe("That promise is retired. Choose money back or we keep looking.");
    expect(errorText("one_month_guarantee_disabled")).toBe("This screen has changed. Reload the page.");
    expect(errorText("invalid_amount")).toBe("Enter the refund in pounds and pence (0 if nothing).");
    expect(errorText("invalid_promise")).toBe("Pick the family's choice.");
  });

  it("today's lines, word for word as the old form has them", () => {
    const today: Record<string, string> = {
      not_authorized: "Admins only.",
      invalid_email: "Enter the family's email address.",
      not_found: "No account with that email.",
      ambiguous: "More than one account matches — check the email.",
      not_a_family: "That account is not a parent.",
      lookup_failed: "Lookup failed — try again.",
      invalid_input: "Check the form.",
      invalid_family: "Look the family up first.",
      invalid_condition: "Say whether the condition was met.",
      outcome_required: "Say what was done.",
      outcome_too_long: "The outcome is too long.",
      notes_too_long: "The notes are too long.",
      save_failed: "Could not save — try again.",
    };
    const oldForm = readFileSync(path.join(__dirname, "GuaranteesClient.tsx"), "utf8");
    for (const [code, text] of Object.entries(today)) {
      expect(errorText(code)).toBe(text);
      expect(oldForm).toContain(`${code}: "${text}"`);
    }
  });

  it("anything else", () => {
    expect(errorText("g4_not_enabled")).toBe("Something went wrong.");
    expect(errorText("nonsense")).toBe("Something went wrong.");
  });
});

describe("the ledger", () => {
  it("columns, condition, amount, recorded, empty", () => {
    expect(LEDGER_COPY.columns).toEqual(["Family", "Choice", "Condition", "Outcome", "Amount", "Refunded", "Recorded"]);
    expect([LEDGER_COPY.met, LEDGER_COPY.notMet, LEDGER_COPY.none]).toEqual(["Met", "Not met", "—"]);
    expect(amountCell("G2", 94_000)).toBe("Refund to issue £940.00");
    expect(amountCell("G5", 0)).toBe("—");
    for (const p of ["G1", "G3", "G4"] as const) expect(amountCell(p, 0)).toBe("Paid out £0.00");
    expect(recordedCell("BAI", MAR_1)).toBe("BAI · 1 Mar 2027");
    expect(LEDGER_COPY.empty).toBe("No guarantees recorded yet.");
  });
});

describe("the Placement Guarantee lines", () => {
  it("heading, intro, columns, link label, empty, error, the cap", () => {
    expect(GOODWILL_COPY).toEqual({
      heading: "Placement Guarantee lines",
      intro: "Added on each family's bill. To add one, open the family's bill.",
      columns: ["Date", "Family", "Nanny", "Amount", "Reason", "Added by"],
      empty: "No Placement Guarantee lines yet.",
      failed: "Could not read Placement Guarantee lines — try again",
    });
    expect(billLinkLabel("Ahmed family")).toBe("Open the Ahmed family's bill");
    expect(truncatedNote(500)).toBe("Showing the newest 500.");
  });
});

describe("no line says tracking", () => {
  it("in any fixed line or any built one", () => {
    const built = [
      depositLine({ status: "not_paid" }), balanceLine({ status: "not_paid" }), monthLine({ status: "not_started" }),
      evidenceLine({ nannyName: "Sophie Taylor", latest: null }), errorText("one_month_guarantee_disabled"),
    ];
    const all = JSON.stringify([FORM_COPY, PANEL_COPY, LEDGER_COPY, GOODWILL_COPY, built]);
    expect(all).not.toMatch(/tracking/i);
  });
});
