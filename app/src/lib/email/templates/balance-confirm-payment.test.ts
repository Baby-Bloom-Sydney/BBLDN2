/**
 * balance_payment_link — the family's payment link (plan 07 §5d C, final wording; R7, R13): once on a failed charge,
 * and for the no-card link and BAI's Resend. Subject, opening and button by case; one button to the bill's page; the
 * amount from the bill; no name in the subject.
 */
import { describe, expect, it } from "vitest";
import { SITE_NAME, SITE_URL } from "@/lib/constants";
import { emailFooter, emailHeader } from "@/lib/email/brand";
import { balanceConfirmPaymentEmail, type BalanceConfirmPaymentEmailParams } from "./balance-confirm-payment";

const FOOTER = emailFooter({ terms: "client", termsLabel: "Terms of Service" });
const URL = `${SITE_URL}/balance/${"A".repeat(43)}`;

const base = (over: Partial<BalanceConfirmPaymentEmailParams> = {}): BalanceConfirmPaymentEmailParams => ({
  firstName: "Olivia",
  linkCase: "authentication_required",
  duePence: 79_000,
  card: { brand: "visa", last4: "4242" },
  url: URL,
  ...over,
});

const textOf = (html: string): string => html.replace(FOOTER, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const TAIL = "You can pay by card or Apple Pay. The link is just for you, so please don't forward it.";

describe("balanceConfirmPaymentEmail — by case", () => {
  it("the bank needs confirmation", () => {
    const { subject, html } = balanceConfirmPaymentEmail(base());
    expect(subject).toBe(`Please confirm your ${SITE_NAME} payment of £790.00`);
    expect(textOf(html)).toContain(
      "Your balance Hi Olivia, We tried to take your balance of £790.00, but your bank wants you to confirm the payment first. This is a normal security check. " +
        `Confirm and pay £790.00 ${TAIL}`,
    );
  });

  it("declined", () => {
    const { subject, html } = balanceConfirmPaymentEmail(base({ linkCase: "card_declined" }));
    expect(subject).toBe(`Your ${SITE_NAME} payment of £790.00 didn't go through`);
    expect(textOf(html)).toContain(
      "Hi Olivia, We tried to take your balance of £790.00 from your Visa ending 4242, but the payment didn't go through. You can try the same card again or use a different one. " +
        `Pay £790.00 ${TAIL}`,
    );
  });

  it("declined with no card known: the card is left out", () => {
    expect(textOf(balanceConfirmPaymentEmail(base({ linkCase: "card_declined", card: null })).html)).toContain(
      "We tried to take your balance of £790.00, but the payment didn't go through.",
    );
  });

  it("no saved card", () => {
    const { subject, html } = balanceConfirmPaymentEmail(base({ linkCase: "no_card", card: null }));
    expect(subject).toBe(`Pay your ${SITE_NAME} balance of £790.00`);
    expect(textOf(html)).toContain(`Hi Olivia, Your final bill is ready. Your balance is £790.00. Pay £790.00 ${TAIL}`);
  });
});

describe("balanceConfirmPaymentEmail — frame", () => {
  it("one button to the bill's page, and the footer's legal links only", () => {
    const { html } = balanceConfirmPaymentEmail(base());
    expect(html).toContain(emailHeader());
    expect(html).toContain(FOOTER);
    const hrefs = Array.from(html.matchAll(/href="([^"]*)"/g), (m) => m[1]);
    expect(hrefs.filter((h) => !h.startsWith(`${SITE_URL}/legal/`))).toEqual([URL]);
  });

  it("subjects carry no name and are one line", () => {
    for (const linkCase of ["authentication_required", "card_declined", "no_card"] as const) {
      expect(balanceConfirmPaymentEmail(base({ linkCase, firstName: "Olivia\nBcc: x" })).subject).not.toMatch(/Olivia|[\r\n]/);
    }
  });

  it("the name and the URL are escaped", () => {
    const { html } = balanceConfirmPaymentEmail(base({ firstName: `"><script>`, url: `${SITE_URL}/balance/"onmouseover="x` }));
    expect(html).not.toContain("<script>");
    expect(html).toContain("Hi &quot;&gt;&lt;script&gt;,");
    expect(html).toContain('href="http');
    expect(html).not.toContain('"onmouseover="');
  });

  it("no name → Hello,; never free or tracking", () => {
    const text = textOf(balanceConfirmPaymentEmail(base({ firstName: " " })).html);
    expect(text).toContain("Your balance Hello, We tried");
    expect(text).not.toMatch(/\bfree\b|tracking/i);
  });
});
