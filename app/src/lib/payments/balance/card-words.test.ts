/**
 * The saved card as words (plan 07 §5d): "Visa ending 4242" in the family's emails, "Visa •••• 4242" on BAI's panel
 * (03's rule). Stripe's lower-case brand ids read as people write them; never more of the card than the last four.
 */
import { describe, expect, it } from "vitest";
import { cardBrandWords, cardDots, cardEnding } from "./card-words";

describe("cardBrandWords", () => {
  it.each([
    ["visa", "Visa"],
    ["mastercard", "Mastercard"],
    ["amex", "Amex"],
    ["jcb", "JCB"],
    ["unionpay", "UnionPay"],
    ["diners_club", "Diners Club"],
  ])("%s → %s", (brand, words) => {
    expect(cardBrandWords(brand)).toBe(words);
  });
});

describe("cardEnding and cardDots", () => {
  const card = { brand: "visa", last4: "4242" };

  it("the emails say 'Visa ending 4242'", () => {
    expect(cardEnding(card)).toBe("Visa ending 4242");
  });

  it("the panel says 'Visa •••• 4242'", () => {
    expect(cardDots(card)).toBe("Visa •••• 4242");
  });
});
