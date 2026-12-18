/**
 * balance_bill — the family's final bill at approval (plan 07 §5d B, final wording; R13). Every amount is the bill's
 * own, as approved (the first-week line, the goodwill lines, the deposit credit, the due or owed-back figure); names
 * from data, escaped. The subject carries the amount and no name. One closing line by case: saved card, no card, £0,
 * owed back.
 */
import { describe, expect, it } from "vitest";
import { SITE_NAME, SITE_URL } from "@/lib/constants";
import { emailFooter, emailHeader } from "@/lib/email/brand";
import cases from "@/lib/payments/balance/bill-cases.json";
import type { BillTerms } from "@/lib/payments/balance/terms";
import { balanceBillEmail, type BalanceBillEmailParams } from "./balance-bill";

const TERMS: BillTerms = cases.terms;
const FOOTER = emailFooter({ terms: "client", termsLabel: "Terms of Service" });
const MINUS = "−";

const base = (over: Partial<BalanceBillEmailParams> = {}): BalanceBillEmailParams => ({
  firstName: "Olivia",
  nannyFirstName: "Sophie",
  terms: TERMS,
  depositCreditPence: 15_000,
  firstWeek: { hours: 28, pence: 56_000 },
  goodwill: [],
  duePence: 79_000,
  owedBackPence: 0,
  card: { brand: "visa", last4: "4242" },
  ...over,
});

const textOf = (html: string): string => html.replace(FOOTER, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("balanceBillEmail — subject and frame", () => {
  it("the subject carries the amount, one line, no name", () => {
    const { subject } = balanceBillEmail(base());
    expect(subject).toBe(`Your ${SITE_NAME} bill: £790.00`);
    expect(subject).not.toMatch(/Olivia|Sophie|[\r\n]/);
  });

  it.each([
    ["due", base(), `Your ${SITE_NAME} bill: £790.00`],
    ["nothing to pay", base({ duePence: 0, firstWeek: { hours: 37.5, pence: 75_000 } }), `Your ${SITE_NAME} bill: £0.00`],
    ["owed back", base({ duePence: 0, owedBackPence: 15_000, firstWeek: { hours: 37.5, pence: 75_000 } }), `Your ${SITE_NAME} bill: £150.00 back to you`],
  ])("the subject by case: %s", (_case, params, expected) => {
    expect(balanceBillEmail(params).subject).toBe(expected);
  });

  it("the shared header and the client footer; no link but the footer's legal links", () => {
    const { html } = balanceBillEmail(base());
    expect(html).toContain(emailHeader());
    expect(html).toContain(FOOTER);
    const hrefs = Array.from(html.matchAll(/href="([^"]*)"/g), (m) => m[1]);
    expect(hrefs.every((h) => h.startsWith(`${SITE_URL}/legal/`))).toBe(true);
  });

  it("never says free or tracking", () => {
    for (const p of [base(), base({ card: null }), base({ duePence: 0 }), base({ duePence: 0, owedBackPence: 15_000 })]) {
      expect(textOf(balanceBillEmail(p).html)).not.toMatch(/\bfree\b|tracking/i);
    }
  });
});

describe("balanceBillEmail — the final wording (B)", () => {
  it("28 hours, deposit paid, saved card: the whole email, line by line", () => {
    expect(textOf(balanceBillEmail(base()).html)).toContain(
      [
        "Your final bill",
        "Hi Olivia,",
        "Thanks for talking with us after Sophie's first week. Here is your final bill:",
        "Placement fee: £1,500.00",
        `Deposit paid: ${MINUS}£150.00`,
        `First week: 28 hrs × £20.00 = ${MINUS}£560.00`,
        "Balance: £790.00",
        "We'll take £790.00 from your Visa ending 4242 soon. You don't need to do anything.",
        "If anything looks wrong, get in touch and we'll sort it out.",
      ].join(" "),
    );
  });

  it("the balance line is bold", () => {
    expect(balanceBillEmail(base()).html).toMatch(/<strong>Balance: £790\.00<\/strong>/);
  });

  it("each guarantee line: its reason, the Nanny Placement Guarantee name, then minus the amount", () => {
    const text = textOf(balanceBillEmail(base({ goodwill: [{ note: "Mia Jones's first week", pence: 30_000 }], duePence: 49_000 })).html);
    expect(text).toContain(`First week: 28 hrs × £20.00 = ${MINUS}£560.00 Mia Jones's first week (Nanny Placement Guarantee): ${MINUS}£300.00 Balance: £490.00`);
  });

  it("hours over the cap show the capped hours the amount was made from", () => {
    const text = textOf(balanceBillEmail(base({ firstWeek: { hours: 40, pence: 75_000 }, duePence: 60_000 })).html);
    expect(text).toContain(`First week: 37.5 hrs × £20.00 = ${MINUS}£750.00`);
  });

  it("no saved card: the secure-link line", () => {
    expect(textOf(balanceBillEmail(base({ card: null })).html)).toContain("Balance: £790.00 We'll email you a secure link to pay £790.00.");
  });

  it("£0: nothing more to pay", () => {
    const text = textOf(balanceBillEmail(base({ duePence: 0, goodwill: [{ note: "Extra trial week with Sophie", pence: 60_000 }], firstWeek: { hours: 37.5, pence: 75_000 } })).html);
    expect(text).toContain("Balance: £0.00 There's nothing more to pay. Thank you.");
  });

  it("owed back: a minus balance and the refund line", () => {
    const text = textOf(balanceBillEmail(base({ duePence: 0, owedBackPence: 15_000, firstWeek: { hours: 37.5, pence: 75_000 } })).html);
    expect(text).toContain(`Balance: ${MINUS}£150.00 You've paid £150.00 more than your bill, so we'll refund £150.00 to you.`);
  });

  it("no deposit credit: no deposit line", () => {
    const text = textOf(balanceBillEmail(base({ depositCreditPence: 0, duePence: 94_000 })).html);
    expect(text).not.toContain("Deposit paid");
    expect(text).toContain(`Placement fee: £1,500.00 First week: 28 hrs × £20.00 = ${MINUS}£560.00 Balance: £940.00`);
  });

  it("the bill's own terms are used", () => {
    const text = textOf(balanceBillEmail(base({ terms: { feePence: 160_000, flatHourlyPence: 2_200, maxHours: 30 }, firstWeek: { hours: 27.75, pence: 61_050 } })).html);
    expect(text).toContain("Placement fee: £1,600.00");
    expect(text).toContain(`First week: 27.75 hrs × £22.00 = ${MINUS}£610.50`);
  });
});

describe("balanceBillEmail — names from data", () => {
  it("no first name → Hello,", () => {
    expect(textOf(balanceBillEmail(base({ firstName: null })).html)).toContain("Your final bill Hello, Thanks for talking");
  });

  it("names, notes and the card brand are escaped", () => {
    const { html } = balanceBillEmail(base({
      firstName: `<b>"O'Liv&ia"</b>`, nannyFirstName: "<img src=x>", goodwill: [{ note: "<script>x</script>", pence: 100 }],
      card: { brand: "<i>", last4: "4242" },
    }));
    expect(html).not.toMatch(/<b>|<img|<script>|<i>/);
    expect(html).toContain("Hi &lt;b&gt;&quot;O&#39;Liv&amp;ia&quot;&lt;/b&gt;,");
    expect(html).toContain("after &lt;img src=x&gt;'s first week");
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt; (Nanny Placement Guarantee):");
  });
});
