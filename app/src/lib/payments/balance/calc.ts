/**
 * The bill as pure sums (brief 07 §1, D2–D6; plan 07 R2). Amendment 22's `bill_approve` makes the same sums in
 * SQL; `bill-cases.json` is the one case table both are tested against.
 *
 * - first week = min(hours, cap) × the flat rate, whole pence;
 * - due = fee − first week − goodwill − deposit paid (not refunded): above 0 it is charged, below 0 it is owed back;
 * - the estimate at placement uses the position's weekly hours, capped the same way.
 *
 * Hours are quarter-hour steps, above 0 and at most 168. Every amount is whole, non-negative pence.
 */
import type { BillTerms } from "./terms";

const QUARTERS_PER_HOUR = 4;
const MOST_HOURS_IN_A_WEEK = 168;
const NOTHING = 0;

/** Quarter-hour steps, above 0 and at most 168 (amendment 22's CHECK). */
export function isBillHours(hours: number): boolean {
  return (
    Number.isFinite(hours) &&
    hours > 0 &&
    hours <= MOST_HOURS_IN_A_WEEK &&
    Number.isInteger(hours * QUARTERS_PER_HOUR)
  );
}

const isWholePence = (v: number) => Number.isInteger(v) && v >= 0;

function assertPence(label: string, v: number): void {
  if (!isWholePence(v)) throw new RangeError(`${label} must be whole, non-negative pence`);
}

/** What the first week takes off the bill. Throws a RangeError on hours outside `isBillHours`. */
export function firstWeekPence(hours: number, terms: BillTerms): number {
  if (!isBillHours(hours)) throw new RangeError("hours must be quarter-hour steps in (0, 168]");
  return Math.round(Math.min(hours, terms.maxHours) * terms.flatHourlyPence);
}

/** The estimate's hours: the position's weekly hours, capped; null when there are none to use. */
export function estimateHours(hoursPerWeek: number | null | undefined, terms: BillTerms): number | null {
  if (hoursPerWeek === null || hoursPerWeek === undefined || !isBillHours(hoursPerWeek)) return null;
  return Math.min(hoursPerWeek, terms.maxHours);
}

export interface DepositState {
  readonly depositPence: number | null;
  readonly depositPaid: boolean;
  readonly depositRefunded: boolean;
}

/** The deposit she paid comes off the bill while it is not refunded. A row with no recorded amount gives none. */
export function depositCreditPence(d: DepositState): number {
  if (!d.depositPaid || d.depositRefunded || d.depositPence === null) return NOTHING;
  assertPence("deposit", d.depositPence);
  return d.depositPence;
}

export interface BillInput {
  readonly feePence: number;
  readonly firstWeekPence: number;
  readonly goodwillPence: readonly number[];
  readonly depositCreditPence: number;
}

export interface BillResult {
  readonly chargePence: number;
  readonly owedBackPence: number;
}

/** fee − first week − goodwill − deposit → what is charged, or what is owed back. */
export function computeBill(input: BillInput): BillResult {
  assertPence("fee", input.feePence);
  assertPence("first week", input.firstWeekPence);
  assertPence("deposit credit", input.depositCreditPence);
  input.goodwillPence.forEach((g) => assertPence("goodwill", g));
  const goodwill = input.goodwillPence.reduce((sum, g) => sum + g, NOTHING);
  const net = input.feePence - input.firstWeekPence - goodwill - input.depositCreditPence;
  return Object.freeze({ chargePence: Math.max(NOTHING, net), owedBackPence: Math.max(NOTHING, -net) });
}
