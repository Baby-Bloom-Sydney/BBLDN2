/**
 * The bill's terms (brief 07, plan 07 R2): the fee, the flat first-week rate and the most hours that come off.
 * Today's terms come from config only; a bill keeps its own copy from the day it opens (amendment 22's
 * `bill_fee_pence`, `bill_flat_hourly_pence`, `bill_max_hours`), and every later sum uses that copy.
 */
import { PRICES } from "@/config/prices";
import { FIRST_WEEK_OFF_BILL } from "@/config/offer";

export interface BillTerms {
  readonly feePence: number;
  readonly flatHourlyPence: number;
  readonly maxHours: number;
}

/** Today's terms, for a bill that opens now. */
export function currentTerms(): BillTerms {
  return Object.freeze({
    feePence: PRICES.dfy.feePence,
    flatHourlyPence: FIRST_WEEK_OFF_BILL.flatHourlyPence,
    maxHours: FIRST_WEEK_OFF_BILL.maxHours,
  });
}

/** The copy as the database returns it (`numeric` hours may arrive as a string). */
export interface StoredTerms {
  readonly fee_pence?: unknown;
  readonly flat_hourly_pence?: unknown;
  readonly max_hours?: unknown;
}

const isWholePence = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

function positiveNumber(v: unknown): number | null {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
}

/** The bill's own terms, or null when the copy is missing or malformed. */
export function termsOf(stored: StoredTerms): BillTerms | null {
  const maxHours = positiveNumber(stored.max_hours);
  if (!isWholePence(stored.fee_pence) || !isWholePence(stored.flat_hourly_pence) || maxHours === null) return null;
  return Object.freeze({ feePence: stored.fee_pence, flatHourlyPence: stored.flat_hourly_pence, maxHours });
}
