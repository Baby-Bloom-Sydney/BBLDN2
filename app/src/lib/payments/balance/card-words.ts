/**
 * The saved card as words (plan 07 §5d). The family's emails say "Visa ending 4242" (screen readers read "••••"
 * badly); BAI's panel keeps 03's "Visa •••• 4242". Stripe's lower-case brand ids read as people write them, by 03's
 * rule (`src/lib/deposit/copy.ts`, whose helper is not exported). Never more of the card than the last four.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

export interface CardFacts {
  readonly brand: string;
  readonly last4: string;
}

const BRAND_WORDS: ReadonlyMap<string, string> = new Map([
  ["jcb", "JCB"],
  ["unionpay", "UnionPay"],
]);

/** "visa" → "Visa", "diners_club" → "Diners Club"; JCB and UnionPay as written. */
export function cardBrandWords(brand: string): string {
  return BRAND_WORDS.get(brand) ?? brand.split("_").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

/** "Visa ending 4242" — the emails. */
export function cardEnding(card: CardFacts): string {
  return `${cardBrandWords(card.brand)} ending ${card.last4}`;
}

/** "Visa •••• 4242" — the admin panel. */
export function cardDots(card: CardFacts): string {
  return `${cardBrandWords(card.brand)} •••• ${card.last4}`;
}
