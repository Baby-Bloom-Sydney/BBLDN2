/**
 * The balance marker (plan 07 R4, R8). The bill's one PaymentIntent carries `bb_balance_bill` = the bill's
 * `parent_subscriptions.id` in its metadata; the webhook sends a marked intent to 07's branch first, whatever the
 * flag. An intent without it goes to today's handlers unchanged.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

export const BALANCE_MARKER = "bb_balance_bill";

/** Does this PaymentIntent (or anything shaped like one) carry the marker as its own, non-empty text key? */
export function isBalanceIntent(pi: unknown): boolean {
  if (typeof pi !== "object" || pi === null) return false;
  const metadata: unknown = (pi as { readonly metadata?: unknown }).metadata;
  if (typeof metadata !== "object" || metadata === null || !Object.prototype.hasOwnProperty.call(metadata, BALANCE_MARKER)) {
    return false;
  }
  const value: unknown = (metadata as Readonly<Record<string, unknown>>)[BALANCE_MARKER];
  return typeof value === "string" && value.length > 0;
}
