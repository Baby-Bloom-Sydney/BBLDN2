/**
 * balance_estimate — the family's estimated bill at the first placement (plan 07 §5d A, final wording; R11, R13).
 * Sent once by `src/lib/payments/balance/first-week.ts`. Amounts come from the bill's terms, the deposit and the
 * position's weekly hours (capped), through `calc.ts` and the shared case table; names and dates from data, escaped.
 * The subject carries no name. No hours on the position → no first-week line and no "about" figure.
 */
import { describe, expect, it } from "vitest";
import { SITE_NAME, SITE_URL } from "@/lib/constants";
import { emailFooter, emailHeader } from "@/lib/email/brand";
import cases from "@/lib/payments/balance/bill-cases.json";
import type { BillTerms } from "@/lib/payments/balance/terms";
import { balanceEstimateEmail, type BalanceEstimateEmailParams } from "./balance-estimate";

const TERMS: BillTerms = cases.terms;
const FOOTER = emailFooter({ terms: "client", termsLabel: "Terms of Service" });
const MINUS = "−";

const base = (over: Partial<BalanceEstimateEmailParams> = {}): BalanceEstimateEmailParams => ({
  firstName: "Olivia",
  nannyFirstName: "Sophie",
  nannyLastName: "Taylor",
  startDate: "2027-02-08",
  terms: TERMS,
  deposit: { depositPence: 15_000, depositPaid: true, depositRefunded: false },
  hoursPerWeek: 25,
  ...over,
});

/** The body's text, tags dropped and whitespace single-spaced. */
const textOf = (html: string): string => html.replace(FOOTER, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("balanceEstimateEmail — subject and frame", () => {
  it("the subject is fixed, one line, no name", () => {
    const { subject } = balanceEstimateEmail(base());
    expect(subject).toBe(`Your estimated ${SITE_NAME} bill`);
    expect(subject).not.toMatch(/Olivia|Sophie|[\r\n]/);
  });

  it("the shared header and the client footer; no link but the footer's legal links", () => {
    const { html } = balanceEstimateEmail(base());
    expect(html).toContain(emailHeader());
    expect(html).toContain(FOOTER);
    const hrefs = Array.from(html.matchAll(/href="([^"]*)"/g), (m) => m[1]);
    expect(hrefs.every((h) => h.startsWith(`${SITE_URL}/legal/`))).toBe(true);
  });

  it("never says free or tracking", () => {
    for (const p of [base(), base({ hoursPerWeek: null }), base({ firstName: null })]) {
      expect(textOf(balanceEstimateEmail(p).html)).not.toMatch(/\bfree\b|tracking/i);
    }
  });
});

describe("balanceEstimateEmail — the final wording (A)", () => {
  it("25 hours, deposit paid: the whole email, line by line", () => {
    const text = textOf(balanceEstimateEmail(base()).html);
    expect(text).toContain(
      [
        "Your estimated bill",
        "Hi Olivia,",
        "Sophie Taylor starts with you on Monday 8 February. Here is what we expect your bill to be:",
        "Placement fee: £1,500.00",
        `Deposit paid: ${MINUS}£150.00`,
        `First week (estimate): 25 hrs × £20.00 = ${MINUS}£500.00`,
        "Balance (estimate): about £850.00",
        "This is an estimate. Your final bill uses the hours on Sophie's first-week invoice.",
        "After Sophie's first week, we'll check in with you both. We only take the balance once you're happy with Sophie, and we'll send you the final amount first.",
      ].join(" "),
    );
  });

  it("the balance line is bold", () => {
    expect(balanceEstimateEmail(base()).html).toMatch(/<strong>Balance \(estimate\): about £850\.00<\/strong>/);
  });

  it.each(cases.estimates.filter((c) => c.chargePence !== null))("case table: $name", (c) => {
    const text = textOf(balanceEstimateEmail(base({ hoursPerWeek: c.hoursPerWeek })).html);
    const pounds = (p: number) => `£${(p / 100).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;
    expect(text).toContain(`First week (estimate): ${c.estimateHours} hrs × £20.00 = ${MINUS}${pounds(c.firstWeekPence ?? 0)}`);
    expect(text).toContain(`Balance (estimate): about ${pounds(c.chargePence ?? 0)}`);
  });

  it.each(cases.estimates.filter((c) => c.chargePence === null))("no estimate: $name", (c) => {
    const text = textOf(balanceEstimateEmail(base({ hoursPerWeek: c.hoursPerWeek })).html);
    expect(text).not.toContain("First week");
    expect(text).not.toContain("about");
    expect(text).not.toContain("Balance");
    expect(text).toContain(`Placement fee: £1,500.00 Deposit paid: ${MINUS}£150.00 Your first week comes off your bill once Sophie's first-week invoice is in.`);
    expect(text).not.toContain("This is an estimate.");
    expect(text).toContain("After Sophie's first week, we'll check in with you both.");
  });

  it("no deposit credit (unpaid or refunded): no deposit line, and the balance has none taken off", () => {
    for (const deposit of [
      { depositPence: null, depositPaid: false, depositRefunded: false },
      { depositPence: 15_000, depositPaid: true, depositRefunded: true },
    ]) {
      const text = textOf(balanceEstimateEmail(base({ deposit })).html);
      expect(text).not.toContain("Deposit paid");
      expect(text).toContain(`Placement fee: £1,500.00 First week (estimate): 25 hrs × £20.00 = ${MINUS}£500.00 Balance (estimate): about £1,000.00`);
    }
  });

  it("quarter hours read as written; the bill's own terms are used", () => {
    const text = textOf(balanceEstimateEmail(base({ hoursPerWeek: 27.75, terms: { feePence: 160_000, flatHourlyPence: 2_200, maxHours: 30 } })).html);
    expect(text).toContain(`Placement fee: £1,600.00`);
    expect(text).toContain(`First week (estimate): 27.75 hrs × £22.00 = ${MINUS}£610.50`);
    expect(text).toContain("Balance (estimate): about £839.50");
  });
});

describe("balanceEstimateEmail — names and dates from data", () => {
  it("no first name → Hello,; no last name → the first name alone", () => {
    const text = textOf(balanceEstimateEmail(base({ firstName: "  ", nannyLastName: null })).html);
    expect(text).toContain("Hello, Sophie starts with you on Monday 8 February.");
  });

  it("names are escaped (all five characters)", () => {
    const { html } = balanceEstimateEmail(base({ firstName: `<b>"O'Liv&ia"</b>`, nannyFirstName: "<img src=x>", nannyLastName: "T&'\"" }));
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<img");
    expect(html).toContain("Hi &lt;b&gt;&quot;O&#39;Liv&amp;ia&quot;&lt;/b&gt;,");
    expect(html).toContain("&lt;img src=x&gt; T&amp;&#39;&quot; starts with you");
  });

  it("the start date is the London calendar date's words, whatever the host zone", () => {
    const zone = process.env.TZ;
    try {
      for (const tz of ["Pacific/Kiritimati", "America/Los_Angeles", "UTC"]) {
        process.env.TZ = tz;
        expect(textOf(balanceEstimateEmail(base({ startDate: "2027-03-28" })).html)).toContain("starts with you on Sunday 28 March.");
      }
    } finally {
      process.env.TZ = zone;
    }
  });
});
