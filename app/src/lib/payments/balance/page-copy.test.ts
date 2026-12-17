/**
 * Wording D (plan 07 §5d, final): the family's payment page, line by line. Money through `formatPence`; the card as
 * "Visa ending 4242" (screen readers read "••••" badly). Plus the two lines plan §5 names for the done page
 * ("We're confirming your payment") and an unavailable key ("Payment is not available right now").
 */
import { describe, expect, it } from "vitest";
import { amountLine, finalBillLine, PAY_COPY, payButton, savedCardButton } from "./page-copy";

describe("wording D", () => {
  it("has the page's fixed lines exactly", () => {
    expect(PAY_COPY).toEqual({
      heading: "Pay your balance",
      orAnother: "Or use another card or Apple Pay",
      processing: "Processing your payment…",
      failed: "Your payment didn't go through. Please try again or use another card.",
      done: "Payment received. Thank you.",
      alreadyPaid: "This bill is already paid. Thank you.",
      invalid: "This link isn't valid. Please contact us.",
      confirming: "We're confirming your payment.",
      unavailable: "Payment is not available right now.",
    });
    expect(Object.isFrozen(PAY_COPY)).toBe(true);
  });

  it("writes the amount, the buttons and the line under the amount from data", () => {
    expect(amountLine(79_000)).toBe("£790.00");
    expect(amountLine(150_000)).toBe("£1,500.00");
    expect(payButton(79_000)).toBe("Pay £790.00");
    expect(savedCardButton(79_000, { brand: "visa", last4: "4242" })).toBe("Pay £790.00 with Visa ending 4242");
    expect(savedCardButton(5, { brand: "american_express", last4: "0005" })).toBe("Pay £0.05 with American Express ending 0005");
    expect(finalBillLine("Sophie")).toBe("Your final bill after Sophie's first week.");
  });

  it("never says free or tracking", () => {
    const all = [...Object.values(PAY_COPY), payButton(1), savedCardButton(1, { brand: "visa", last4: "4242" }), finalBillLine("Sophie")].join(" ");
    expect(all).not.toMatch(/\bfree\b|tracking/i);
  });
});
