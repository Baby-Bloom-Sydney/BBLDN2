/**
 * The family's money for the one-month guarantee, pure (plan 08 R2–R7, R9; brief 08 §0.3, §0.5, §0.9, §0.10, §5).
 * Every figure comes from stored records, in whole pence. Nothing here reads, writes or calls Stripe.
 *
 * - **Matched refunds (R3):** the family's processed refund rows that refunded the deposit or the balance payment (by
 *   the refunded payment's id), or 03's bank-transfer refund row while the deposit was paid by bank transfer. Every
 *   other row is ignored (a duplicate deposit's refund, an older payment's).
 * - **Fee actually paid (R4):** the paid deposit + the paid balance − matched refunds, never below zero.
 * - **A money-back row's refunds (R5):** matched refunds at or after it was recorded; earlier ones were already off
 *   the pre-fill.
 * - **Owed back (R6):** shown when 07 froze an amount; refunded once matched refunds since approval reach it.
 * - **Deposit refunded (R7):** shown when the deposit is stamped refunded; the amount is its matched refunds.
 * - An odd record (a paid deposit or balance with no amount; a matched refund with none) gives `null`: the caller
 *   shows "Could not read payments", never a wrong figure (R11).
 *
 * BB-wave2-231126/b08, 2026-12-18.
 */

const NOTHING = 0;
const NOT_PAID = Object.freeze({ status: "not_paid" } as const);

export type DepositMethod = "card" | "bank_transfer";
export type BillChargeState = "charging" | "failed" | "link" | "paid" | "closed";

/** The family's `parent_subscriptions` row, as `read-money.ts` parses it. */
export interface MoneyRow {
  readonly parentUserId: string;
  readonly familyType: string | null;
  readonly depositPence: number | null;
  readonly depositPaidAt: string | null;
  readonly depositRefundedAt: string | null;
  readonly depositMethod: DepositMethod | null;
  readonly depositPaymentId: string | null;
  readonly balancePence: number | null;
  readonly billPaidAt: string | null;
  readonly billChargeState: BillChargeState | null;
  readonly billPaymentId: string | null;
  readonly billApprovedAt: string | null;
  readonly billConfirmedPlacementId: string | null;
  readonly billOwedBackPence: number | null;
  readonly placementId: string | null;
  readonly windowEndsAt: string | null;
}

/** One processed `refund_requests` row of the family. */
export interface RefundRecord {
  readonly pence: number | null;
  readonly processedAt: string;
  /** `calculation_breakdown.payment_intent_id`: the refunded payment (a Stripe refund). */
  readonly paymentIntentId: string | null;
  /** `calculation_breakdown.source`: `bank_transfer` for 03's recorded bank refund. */
  readonly source: string | null;
}

export type RefundSource = "stripe" | "bank_transfer";

export interface MatchedRefund {
  readonly pence: number;
  readonly processedAt: string;
  readonly payment: "deposit" | "balance";
  readonly source: RefundSource;
}

export type DepositPaid =
  | { readonly status: "paid"; readonly pence: number; readonly paidAt: string; readonly method: DepositMethod | null }
  | { readonly status: "not_paid" };

export type BalancePaid =
  | { readonly status: "paid"; readonly pence: number; readonly paidAt: string }
  | { readonly status: "closed"; readonly pence: number; readonly closedAt: string }
  | { readonly status: "not_paid" };

export interface OwedBack {
  readonly pence: number;
  /** When matched refunds since approval first reached it; null while it is still owed. */
  readonly refundedAt: string | null;
}

export interface DepositRefund {
  readonly pence: number;
  readonly at: string;
}

export interface Confirmed {
  readonly placementId: string;
  readonly approvedAt: string;
}

export interface FamilyMoney {
  readonly parentUserId: string;
  /** A `parent_subscriptions` row exists. */
  readonly hasPlan: boolean;
  readonly isDfy: boolean;
  readonly deposit: DepositPaid;
  readonly balance: BalancePaid;
  readonly refundedPence: number;
  readonly feeActuallyPaidPence: number;
  readonly owedBack: OwedBack | null;
  readonly depositRefund: DepositRefund | null;
  readonly confirmed: Confirmed | null;
  readonly currentPlacementId: string | null;
  readonly windowEndsAt: string | null;
  /** For the Stripe links, built on the server (R10). */
  readonly paymentIds: { readonly deposit: string | null; readonly balance: string | null };
  readonly refunds: readonly MatchedRefund[];
}

export interface RefundState {
  readonly refundedPence: number;
  readonly stillToRefundPence: number;
  readonly latestAt: string | null;
  /** Distinct, Stripe first. */
  readonly sources: readonly RefundSource[];
}

const sum = (refunds: readonly MatchedRefund[]): number => refunds.reduce((total, r) => total + r.pence, NOTHING);
const atOrAfter = (refunds: readonly MatchedRefund[], iso: string | null): readonly MatchedRefund[] => {
  if (iso === null) return refunds;
  const from = Date.parse(iso);
  return refunds.filter((r) => Date.parse(r.processedAt) >= from);
};

function matchOne(row: MoneyRow, refund: RefundRecord): Omit<MatchedRefund, "pence"> | null {
  const { paymentIntentId: id } = refund;
  if (id !== null && id === row.depositPaymentId) return { processedAt: refund.processedAt, payment: "deposit", source: "stripe" };
  if (id !== null && id === row.billPaymentId) return { processedAt: refund.processedAt, payment: "balance", source: "stripe" };
  if (id === null && refund.source === "bank_transfer" && row.depositMethod === "bank_transfer") {
    return { processedAt: refund.processedAt, payment: "deposit", source: "bank_transfer" };
  }
  return null;
}

/** R3: the refunds of the deposit or the balance, oldest first; null when a matched one has no amount. */
export function matchRefunds(row: MoneyRow, refunds: readonly RefundRecord[]): readonly MatchedRefund[] | null {
  const matched: MatchedRefund[] = [];
  for (const refund of refunds) {
    const match = matchOne(row, refund);
    if (match === null) continue;
    if (refund.pence === null) return null;
    matched.push(Object.freeze({ ...match, pence: refund.pence }));
  }
  const ordered = [...matched].sort((a, b) => Date.parse(a.processedAt) - Date.parse(b.processedAt));
  return Object.freeze(ordered);
}

/** R5: a money-back row's refunds, counted from when it was recorded. */
export function g2RefundState(amountPence: number, recordedAt: string, refunds: readonly MatchedRefund[]): RefundState {
  const since = atOrAfter(refunds, recordedAt);
  const refundedPence = sum(since);
  const sources = (["stripe", "bank_transfer"] as const).filter((s) => since.some((r) => r.source === s));
  return Object.freeze({
    refundedPence,
    stillToRefundPence: Math.max(amountPence - refundedPence, NOTHING),
    latestAt: since.length === 0 ? null : since[since.length - 1].processedAt,
    sources: Object.freeze(sources),
  });
}

/** R6: when the matched refunds since approval first reach the amount owed back. */
function owedBackOf(row: MoneyRow, refunds: readonly MatchedRefund[]): OwedBack | null {
  const pence = row.billOwedBackPence;
  if (pence === null || pence <= NOTHING) return null;
  let running = NOTHING;
  for (const refund of atOrAfter(refunds, row.billApprovedAt)) {
    running += refund.pence;
    if (running >= pence) return Object.freeze({ pence, refundedAt: refund.processedAt });
  }
  return Object.freeze({ pence, refundedAt: null });
}

function depositOf(row: MoneyRow): DepositPaid | null {
  if (row.depositPaidAt === null) return NOT_PAID;
  if (row.depositPence === null) return null;
  return Object.freeze({ status: "paid", pence: row.depositPence, paidAt: row.depositPaidAt, method: row.depositMethod });
}

function balanceOf(row: MoneyRow): BalancePaid | null {
  if (row.billPaidAt === null) return NOT_PAID;
  if (row.balancePence === null) return null;
  if (row.billChargeState === "closed") return Object.freeze({ status: "closed", pence: row.balancePence, closedAt: row.billPaidAt });
  return Object.freeze({ status: "paid", pence: row.balancePence, paidAt: row.billPaidAt });
}

const paidPence = (p: DepositPaid | BalancePaid): number => (p.status === "not_paid" ? NOTHING : p.pence);

function noPlan(parentUserId: string): FamilyMoney {
  return Object.freeze({
    parentUserId, hasPlan: false, isDfy: false, deposit: NOT_PAID, balance: NOT_PAID,
    refundedPence: NOTHING, feeActuallyPaidPence: NOTHING, owedBack: null, depositRefund: null, confirmed: null,
    currentPlacementId: null, windowEndsAt: null, paymentIds: Object.freeze({ deposit: null, balance: null }), refunds: Object.freeze([]),
  });
}

/** The family's money from her row and her processed refunds; null on an odd record (fail closed). */
export function familyMoney(parentUserId: string, row: MoneyRow | null, refunds: readonly RefundRecord[]): FamilyMoney | null {
  if (row === null) return noPlan(parentUserId);
  const matched = matchRefunds(row, refunds);
  const deposit = depositOf(row);
  const balance = balanceOf(row);
  if (matched === null || deposit === null || balance === null) return null;
  const refundedPence = sum(matched);
  const depositRefunds = matched.filter((r) => r.payment === "deposit");
  return Object.freeze({
    parentUserId,
    hasPlan: true,
    isDfy: row.familyType === "dfy",
    deposit,
    balance,
    refundedPence,
    feeActuallyPaidPence: Math.max(paidPence(deposit) + paidPence(balance) - refundedPence, NOTHING),
    owedBack: owedBackOf(row, matched),
    depositRefund: row.depositRefundedAt === null ? null : Object.freeze({ pence: sum(depositRefunds), at: row.depositRefundedAt }),
    confirmed: row.billConfirmedPlacementId === null || row.billApprovedAt === null
      ? null
      : Object.freeze({ placementId: row.billConfirmedPlacementId, approvedAt: row.billApprovedAt }),
    currentPlacementId: row.placementId,
    windowEndsAt: row.windowEndsAt,
    paymentIds: Object.freeze({ deposit: row.depositPaymentId, balance: row.billPaymentId }),
    refunds: matched,
  });
}
