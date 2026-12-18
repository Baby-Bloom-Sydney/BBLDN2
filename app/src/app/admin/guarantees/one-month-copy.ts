/**
 * Every line of `/admin/guarantees` with `ONE_MONTH_GUARANTEE_ENABLED` on (plan 08 §5d; brief 08 §0, §3). Pure: no
 * server or client imports. Money through `formatPence`, dates through `formatDay` (the app's clock and locale).
 *
 * The old form's error table is not exported and stays unchanged for flag-off (plan R14), so its six lookup messages
 * and the other unchanged lines are copied here word for word; clean-up deletes the old ones.
 *
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { G2 } from "@/config/offer";
import type { BalancePaid, DepositPaid, DepositRefund, OwedBack, RefundSource, RefundState } from "@/lib/guarantees/money";
import type { ConfirmedNanny, Evidence, GuaranteeMonth } from "@/lib/guarantees/read-panel";
import { formatDay, formatPence } from "./format";
import type { GuaranteePromise } from "./rules";

const NOTHING = 0;

const ERROR_COPY: Readonly<Record<string, string>> = Object.freeze({
  not_authorized: "Admins only.",
  invalid_email: "Enter the family's email address.",
  not_found: "No account with that email.",
  ambiguous: "More than one account matches — check the email.",
  not_a_family: "That account is not a parent.",
  lookup_failed: "Lookup failed — try again.",
  invalid_input: "Check the form.",
  invalid_family: "Look the family up first.",
  invalid_promise: "Pick the family's choice.",
  invalid_condition: "Say whether the condition was met.",
  outcome_required: "Say what was done.",
  outcome_too_long: "The outcome is too long.",
  invalid_amount: "Enter the refund in pounds and pence (0 if nothing).",
  notes_too_long: "The notes are too long.",
  already_recorded: "This promise is already recorded for this family. Money back is once per family.",
  save_failed: "Could not save — try again.",
  promise_retired: "That promise is retired. Choose money back or we keep looking.",
  one_month_guarantee_disabled: "This screen has changed. Reload the page.",
});

export const errorText = (code: string): string => ERROR_COPY[code] ?? "Something went wrong.";

export const FORM_COPY = Object.freeze({
  heading: "Record a guarantee",
  email: "Family email",
  find: "Find",
  choice: "The family's choice",
  choices: Object.freeze({
    G2: "One-month guarantee: money back — refund of the fee paid; the family keeps the app",
    G5: "We keep looking — we keep working with you",
  }),
  refund: "Refund to issue (£)",
  refundHint: "Pre-filled with the fee actually paid. Refund it in Stripe — this only records it.",
  condition: "Condition met",
  conditionHint: "For information only. Claims are accepted either way.",
  outcome: "Outcome — what was done",
  notes: "Notes",
  record: "Record",
  recorded: "Recorded.",
});

export const PANEL_COPY = Object.freeze({
  confirmedHint: "A later nanny's first week is not covered.",
  monthHint: `${G2.windowDays} days from the chosen nanny's first day.`,
  accessHint: "A refund does not change it.",
  evidenceFailed: "Couldn't read the invoices",
  onceOnly: "Money back can be recorded once per family.",
  notDfy: "This account has no done-for-you plan. You can still record money back.",
  readFailed: "Could not read payments — try again",
  readFailedHint: 'Money back needs the payments. You can still record "we keep looking".',
  depositLink: "Open the deposit payment in Stripe",
  balanceLink: "Open the balance payment in Stripe",
  linksOff: "Stripe links are off: the payment mode is not set.",
  bankDeposit: "Paid by bank transfer — refund by bank transfer, then record it on the family's page",
  familyPageLink: "Open the family's page",
});

export function depositLine(deposit: DepositPaid): string {
  if (deposit.status === "not_paid") return "Deposit not paid";
  const how = deposit.method === "bank_transfer" ? "paid by bank transfer" : "paid";
  return `Deposit ${formatPence(deposit.pence)} ${how} ${formatDay(deposit.paidAt)}`;
}

export function balanceLine(balance: BalancePaid): string {
  if (balance.status === "not_paid") return "Balance not paid yet";
  if (balance.status === "closed") return `Balance ${formatPence(balance.pence)} — bill closed ${formatDay(balance.closedAt)}`;
  return `Balance ${formatPence(balance.pence)} paid ${formatDay(balance.paidAt)}`;
}

export const refundedSoFarLine = (pence: number): string => `Refunded so far ${formatPence(pence)}`;
export const feePaidLine = (pence: number): string => `Fee actually paid ${formatPence(pence)}`;

export const confirmedLine = (confirmed: ConfirmedNanny | null): string =>
  confirmed === null ? "No nanny confirmed yet." : `Confirmed nanny: ${confirmed.nannyName} · ${formatDay(confirmed.approvedAt)}`;

/** Open or closed with its dates; with no window set yet, not started. */
export function monthLine(month: GuaranteeMonth): string {
  if (month.status === "not_started" || month.status === "unknown") return "Guarantee month: not started";
  return `Guarantee month: ${formatDay(month.startAt)} – ${formatDay(month.endsAt)} (${month.status})`;
}

export const monthClosedLine = (endsAt: string | null): string => `Closed on ${formatDay(endsAt)}. You can still record a choice.`;
export const accessLine = (on: boolean): string => `App access: ${on ? "on" : "off"}`;

export function evidenceLine(evidence: Evidence): string {
  if (evidence.latest === null) return `${evidence.nannyName}'s invoices: no invoices`;
  return `${evidence.nannyName}'s invoices: the last one is for w/c ${formatDay(evidence.latest.weekStart)}, ${evidence.latest.hours} h`;
}

export const moneyBackRecordedLine = (recordedAt: string): string =>
  `Money back was recorded on ${formatDay(recordedAt)}. It is once per family.`;

export const owedBackLine = (owed: OwedBack): string =>
  `${formatPence(owed.pence)} owed back — ${owed.refundedAt === null ? "refund by hand" : `refunded ${formatDay(owed.refundedAt)}`}`;

export const depositRefundedLine = (refund: DepositRefund): string =>
  `Deposit refunded ${formatPence(refund.pence)} · ${formatDay(refund.at)}`;

export const familyPageHref = (parentUserId: string): string => `/admin/users/${parentUserId}/subscription`;

export interface CopyLine {
  readonly tone: "plain" | "amber";
  readonly text: string;
}

const SOURCE_TEXT: Readonly<Record<RefundSource, string>> = Object.freeze({ stripe: "from Stripe", bank_transfer: "by bank transfer" });

/** A money-back row's refunds: what was refunded (its source, the latest date), then any amount still to refund. */
export function refundStateLines(state: RefundState): readonly CopyLine[] {
  if (state.refundedPence === NOTHING) return Object.freeze([{ tone: "plain", text: "Not refunded yet" }]);
  const sources = state.sources.map((s) => SOURCE_TEXT[s]).join(" and ");
  const refunded: CopyLine = { tone: "plain", text: `Refunded ${formatPence(state.refundedPence)} (${sources}) · ${formatDay(state.latestAt)}` };
  if (state.stillToRefundPence === NOTHING) return Object.freeze([refunded]);
  return Object.freeze([refunded, { tone: "amber", text: `${formatPence(state.stillToRefundPence)} still to refund` }]);
}

export const LEDGER_COPY = Object.freeze({
  columns: Object.freeze(["Family", "Choice", "Condition", "Outcome", "Amount", "Refunded", "Recorded"]),
  met: "Met",
  notMet: "Not met",
  none: "—",
  empty: "No guarantees recorded yet.",
});

/** Money back: the refund to issue. We keep looking: nothing. A retired row: what it paid out. */
export function amountCell(promise: GuaranteePromise, pence: number): string {
  if (promise === "G2") return `Refund to issue ${formatPence(pence)}`;
  if (promise === "G5") return LEDGER_COPY.none;
  return `Paid out ${formatPence(pence)}`;
}

export const recordedCell = (recordedBy: string, recordedAt: string): string => `${recordedBy} · ${formatDay(recordedAt)}`;

export const GOODWILL_COPY = Object.freeze({
  heading: "Placement Guarantee lines",
  intro: "Added on each family's bill. To add one, open the family's bill.",
  columns: Object.freeze(["Date", "Family", "Nanny", "Amount", "Reason", "Added by"]),
  empty: "No Placement Guarantee lines yet.",
  failed: "Could not read Placement Guarantee lines — try again",
});

export const billLinkLabel = (familyLabel: string): string => `Open the ${familyLabel}'s bill`;
export const truncatedNote = (limit: number): string => `Showing the newest ${limit}.`;
