/**
 * /admin/guarantees with `ONE_MONTH_GUARANTEE_ENABLED` on — the pure rules (brief 08 §0.1, §0.2, §4 Change; plan 08
 * §5 PR 08a). Plain module (no server or client imports), shared by the action, the server view and the form.
 *
 * - The family's two choices: money back (G2) and "we keep looking" (G5). G1, G3 and G4 are retired (OPEN §5d) and
 *   refused with `promise_retired`. Earlier rows keep their code and show "(retired)".
 * - Money back is once per family: amendment 15's partial unique index refuses a second G2 (`already_recorded`).
 * - "We keep looking" pays nothing out: it is saved with no payout, whatever the form sent.
 *
 * Imports no retired offer number (`src/config/offer-retired.test.ts`). BB-wave2-231126/b08, 2026-12-18.
 */
import type { GuaranteePromise, GuaranteeRecord } from "./rules";

export const OFFERED = Object.freeze(["G2", "G5"] as const);
export const RETIRED = Object.freeze(["G1", "G3", "G4"] as const);
export type OfferedPromise = (typeof OFFERED)[number];

/** "We keep looking" is saved with this payout. */
export const NO_PAYOUT = 0;

const CHOICE_TEXT: Readonly<Record<GuaranteePromise, string>> = Object.freeze({
  G1: "G1 (retired)",
  G2: "One-month guarantee: money back",
  G3: "G3 (retired)",
  G4: "G4 (retired)",
  G5: "We keep looking",
});

export const isOffered = (p: GuaranteePromise): p is OfferedPromise => (OFFERED as readonly string[]).includes(p);

/** The ledger's "Choice" column. */
export const choiceLabel = (p: GuaranteePromise): string => CHOICE_TEXT[p];

export type OneMonthRuleResult =
  | { readonly ok: true; readonly value: GuaranteeRecord }
  | { readonly ok: false; readonly error: "promise_retired" };

/** A validated record under the one-month rules: retired promises refused, "we keep looking" with no payout. */
export function oneMonthRule(record: GuaranteeRecord): OneMonthRuleResult {
  if (!isOffered(record.promise)) return { ok: false, error: "promise_retired" };
  if (record.promise === "G5") return { ok: true, value: { ...record, paidOutPence: NO_PAYOUT } };
  return { ok: true, value: record };
}

const PENCE_PER_POUND = 100;
const PENCE_DIGITS = 2;

/** Whole pence → the form's pounds text ("940.00"), the inverse of `poundsToPence`. For the pre-filled refund. */
export function penceToPoundsInput(pence: number): string {
  if (!Number.isSafeInteger(pence) || pence < NO_PAYOUT) throw new RangeError("pence must be a whole number, not below zero");
  const pounds = Math.floor(pence / PENCE_PER_POUND);
  const rest = String(pence % PENCE_PER_POUND).padStart(PENCE_DIGITS, "0");
  return `${pounds}.${rest}`;
}
