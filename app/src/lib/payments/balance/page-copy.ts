/**
 * Wording D, the family's payment page (plan 07 §5d, final; decided on BAI's word, 2026-12-16), as one set of
 * constants and builders for the server pages and the client (03's `deposit/copy.ts` pattern). Every amount comes from
 * data, through `formatPence`; the card is "Visa ending 4242" (`card-words.ts`). Two lines come from plan §5 rather than
 * §5d: the done page's "We're confirming your payment" (row `done/page.tsx`) and "Payment is not available right now"
 * (row `publishable-key.ts`).
 *
 * Pure; client-safe and server-safe.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { formatPence } from "@/app/admin/guarantees/format";
import { cardEnding, type CardFacts } from "./card-words";

export const PAY_COPY = Object.freeze({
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

/** The amount under the heading, through `formatPence`. */
export const amountLine = (pence: number): string => formatPence(pence);

/** "Pay <amount>" — the Payment Element's button. */
export const payButton = (pence: number): string => `Pay ${formatPence(pence)}`;

/** "Pay <amount> with Visa ending 4242" — the saved card's button. */
export const savedCardButton = (pence: number, card: CardFacts): string => `${payButton(pence)} with ${cardEnding(card)}`;

/** "Your final bill after Sophie's first week." — under the amount. */
export const finalBillLine = (nannyFirstName: string): string => `Your final bill after ${nannyFirstName}'s first week.`;
