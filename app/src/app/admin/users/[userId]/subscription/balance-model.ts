/**
 * The Bill panel's state and wording as pure functions (plan 07 row B7; ledger + B17; brief §0, §3; 07a handoffs
 * 3–5). `BalancePanel.tsx` renders what `buildBalanceModel` returns and nothing else, so each brief §3 state is
 * unit-tested here. Money with `formatPence`, dates with `formatAuDate` (R11); the card as "Visa •••• 4242" (03).
 *
 * - Before approval the first week uses BAI's edit or entry, else 06's invoice hours, else the estimate.
 * - After approval every figure is the bill's frozen one; the lines are locked.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { formatDayTime, formatPence } from "@/app/admin/guarantees/format";
import { PRICES } from "@/config/prices";
import { APP_LOCALE } from "@/lib/constants";
import { formatAuDate } from "@/lib/format/date";
import { computeBill, depositCreditPence, firstWeekPence, isBillHours } from "@/lib/payments/balance/calc";
import { cardDots } from "@/lib/payments/balance/card-words";
import type { Bill, BillCheckin, BillLine, BillPanel, HoursSource } from "@/lib/payments/balance/read";
import { currentTerms, type BillTerms } from "@/lib/payments/balance/terms";
import type { BillView } from "@/lib/payments/balance/view";

const MINUS = "−";
/** The admin's short name for the family's "Nanny Placement Guarantee" (BAI 2026-12-18, OPEN §5d.2). */
export const GUARANTEE_SHORT_NAME = "Placement Guarantee";
const GUARANTEES_HREF = "/admin/guarantees";
/** Zero pounds with no pence, as the brief's "Close bill at …" button writes it. */
const ZERO = new Intl.NumberFormat(APP_LOCALE, { style: "currency", currency: PRICES.currency.toUpperCase(), maximumFractionDigits: 0 }).format(0);

export interface ModelLine {
  readonly key: string;
  readonly label: string;
  /** Null while the amount isn't known yet. */
  readonly amount: string | null;
  readonly detail: string | null;
  /** A goodwill line BAI can still remove; null otherwise. */
  readonly lineId: string | null;
  readonly added: string | null;
}

export interface CheckinTick {
  readonly note: string | null;
  readonly at: string;
}

export interface CheckinsModel {
  readonly family: CheckinTick | null;
  readonly nanny: CheckinTick | null;
  readonly notHappy: readonly CheckinTick[];
}

export type ActionKind = "charge" | "email_link" | "resend_link" | "close_zero";

export interface BalanceModel {
  readonly lines: readonly ModelLine[];
  readonly total: { readonly label: string; readonly amount: string } | null;
  readonly notes: readonly string[];
  readonly dueBadge: boolean;
  readonly checkinFrom: string | null;
  readonly checkins: CheckinsModel | null;
  /** `enter` by hand (no invoice) or `edit` with a reason (06's invoice is in); null once locked. */
  readonly hours: { readonly mode: "enter" | "edit"; readonly current: number | null } | null;
  readonly canAddGoodwill: boolean;
  readonly approve: { readonly enabled: boolean; readonly blockers: readonly string[] } | null;
  readonly confirmed: string | null;
  readonly status: string | null;
  readonly linkNote: string | null;
  readonly action: { readonly kind: ActionKind; readonly label: string } | null;
  readonly owedBack: { readonly text: string; readonly href: string } | null;
}

interface Hours {
  readonly hours: number;
  readonly source: HoursSource;
  readonly invoiceHours: number | null;
  readonly numbers: readonly string[];
}

const minus = (pence: number): string => (pence > 0 ? `${MINUS}${formatPence(pence)}` : formatPence(0));
const isApproved = (bill: Bill | null): bill is Bill & { readonly approvedAt: string } => bill !== null && bill.approvedAt !== null;
const firstLineOf = (panel: BillPanel): BillLine | undefined => panel.lines.find((l) => l.kind === "first_week");
const goodwillOf = (panel: BillPanel): readonly BillLine[] => panel.lines.filter((l) => l.kind === "goodwill");
const guaranteeLabel = (note: string | null): string => (note === null ? GUARANTEE_SHORT_NAME : `${note} · ${GUARANTEE_SHORT_NAME}`);
const nameOf = (view: BillView, nannyId: string | null) => (nannyId === null ? undefined : view.nannies[nannyId]);
/** The first-week line carries only its placement; the view names that placement's nanny. */
const firstWeekNanny = (view: BillView, line: BillLine) => nameOf(view, line.nannyId ?? view.firstWeekNannyId);

/** The first week's hours as they stand: frozen after approval; before it, BAI's, else 06's invoice. */
function hoursOf(panel: BillPanel, line: BillLine): Hours | null {
  if (isApproved(panel.bill)) {
    if (line.hours === null || line.hoursSource === null) return null;
    return { hours: line.hours, source: line.hoursSource, invoiceHours: line.invoiceHours, numbers: line.invoiceNumbers ?? [] };
  }
  const invoice = panel.firstWeek?.invoice;
  const found = invoice?.status === "found" ? invoice : null;
  const invoiceHours = found?.hours ?? null;
  if ((line.hoursSource === "edited" || line.hoursSource === "hand") && line.hours !== null) {
    return { hours: line.hours, source: line.hoursSource, invoiceHours, numbers: found?.numbers ?? [] };
  }
  return found !== null && isBillHours(found.hours) ? { hours: found.hours, source: "invoice", invoiceHours, numbers: found.numbers } : null;
}

function sourceWords(view: BillView, line: BillLine, h: Hours): string {
  const invoiceSays = h.invoiceHours === null ? "" : ` · invoice says ${h.invoiceHours}`;
  if (h.source === "hand") return `entered by hand${invoiceSays}`;
  if (h.source === "edited") return `edited${invoiceSays}${line.editReason ? ` · ${line.editReason}` : ""}`;
  const nanny = firstWeekNanny(view, line);
  return `from ${h.numbers.join(", ")}${nanny ? ` (${nanny.full})` : ""}`;
}

function knownDetail(view: BillView, line: BillLine, h: Hours, terms: BillTerms): string {
  const capped = Math.min(h.hours, terms.maxHours);
  const parts = [`${capped} hrs × ${formatPence(terms.flatHourlyPence)}`, sourceWords(view, line, h)];
  return (h.hours > terms.maxHours ? [...parts, `capped at ${terms.maxHours}`] : parts).join(" · ");
}

function waitingDetail(view: BillView, line: BillLine, terms: BillTerms): string {
  const invoice = view.panel.firstWeek?.invoice;
  if (invoice?.status === "read_failed") return "No first-week invoice yet — enter the hours";
  // 06's invoice is in, but its hours aren't ones the bill takes (`isBillHours`): BAI edits them, with a reason.
  if (invoice?.status === "found") return `invoice says ${invoice.hours} hrs — not in quarter hours; edit the hours, with a reason`;
  const nanny = firstWeekNanny(view, line);
  const waiting = `waiting for ${nanny ? `${nanny.first}'s` : "the nanny's"} first-week invoice`;
  if (view.estimateHours === null) return waiting;
  const estimate = firstWeekPence(view.estimateHours, terms);
  return `${waiting} · estimate ${view.estimateHours} hrs × ${formatPence(terms.flatHourlyPence)} = ${minus(estimate)}`;
}

function firstWeekRow(view: BillView, terms: BillTerms): ModelLine {
  const base = { key: "first_week", label: "First week", lineId: null };
  const line = firstLineOf(view.panel);
  if (line === undefined) {
    const detail = view.panel.bill === null ? "added when the first nanny is placed" : "No first-week line";
    return { ...base, amount: null, detail, added: null };
  }
  const added = `added ${formatAuDate(line.createdAt)}`;
  const h = hoursOf(view.panel, line);
  if (h === null) return { ...base, amount: null, detail: waitingDetail(view, line, terms), added };
  const pence = isApproved(view.panel.bill) && line.amountPence !== null ? line.amountPence : firstWeekPence(h.hours, terms);
  return { ...base, amount: minus(pence), detail: knownDetail(view, line, h, terms), added };
}

function depositRow(panel: BillPanel): ModelLine {
  const credit = depositCreditPence(panel.deposit);
  const detail = credit > 0 ? null : panel.deposit.depositPaid && panel.deposit.depositRefunded ? "refunded" : "no deposit paid";
  return { key: "deposit", label: "Deposit paid", amount: minus(credit), detail, lineId: null, added: null };
}

function linesOf(view: BillView, terms: BillTerms): readonly ModelLine[] {
  const locked = isApproved(view.panel.bill);
  const goodwill = goodwillOf(view.panel).map((l): ModelLine => ({
    key: l.id, label: guaranteeLabel(l.note), amount: l.amountPence === null ? null : minus(l.amountPence),
    detail: nameOf(view, l.nannyId)?.full ?? null, lineId: locked ? null : l.id, added: `added ${formatAuDate(l.createdAt)}`,
  }));
  const fee: ModelLine = { key: "fee", label: "Placement fee", amount: formatPence(terms.feePence), detail: null, lineId: null, added: null };
  return [fee, depositRow(view.panel), firstWeekRow(view, terms), ...goodwill];
}

/** The first week's pence for the running balance: known hours, or (estimate) the position's. */
function runningTotal(view: BillView, terms: BillTerms): BalanceModel["total"] {
  const line = firstLineOf(view.panel);
  if (view.panel.bill === null || line === undefined) return null;
  const h = hoursOf(view.panel, line);
  const hours = h?.hours ?? view.estimateHours;
  if (hours === null) return null;
  const sum = computeBill({
    feePence: terms.feePence, firstWeekPence: firstWeekPence(hours, terms),
    goodwillPence: goodwillOf(view.panel).map((l) => l.amountPence ?? 0), depositCreditPence: depositCreditPence(view.panel.deposit),
  });
  if (h === null) return sum.chargePence > 0 ? { label: "Balance (estimate)", amount: `about ${formatPence(sum.chargePence)}` } : null;
  return sum.owedBackPence > 0 ? { label: "Owed back", amount: formatPence(sum.owedBackPence) } : { label: "Balance", amount: formatPence(sum.chargePence) };
}

function totalOf(view: BillView, terms: BillTerms): BalanceModel["total"] {
  const bill = view.panel.bill;
  if (!isApproved(bill)) return runningTotal(view, terms);
  if ((bill.owedBackPence ?? 0) > 0) return { label: "Owed back", amount: formatPence(bill.owedBackPence ?? 0) };
  return { label: "Balance", amount: formatPence(bill.duePence ?? 0) };
}

const tick = (c: BillCheckin): CheckinTick => ({ note: c.note, at: formatAuDate(c.recordedAt) });

function checkinsOf(panel: BillPanel): CheckinsModel | null {
  if (panel.bill === null || isApproved(panel.bill) || panel.currentPlacementId === null) return null;
  const current = panel.checkins.filter((c) => c.placementId === panel.currentPlacementId);
  const side = (s: string) => current.find((c) => c.side === s);
  const family = side("family");
  const nanny = side("nanny");
  return {
    family: family ? tick(family) : null,
    nanny: nanny ? tick(nanny) : null,
    notHappy: current.filter((c) => c.side === "not_happy").map(tick),
  };
}

function approveOf(view: BillView, nowMs: number, checkins: CheckinsModel | null): BalanceModel["approve"] {
  const { panel } = view;
  if (panel.bill === null || isApproved(panel.bill) || panel.bill.paidAt !== null) return null;
  const line = firstLineOf(panel);
  const dueAt = panel.paymentDueAt;
  const blockers = [
    checkins?.family && checkins.nanny ? null : "both check-ins",
    dueAt !== null && Date.parse(dueAt) <= nowMs ? null : `the check-in date (${dueAt === null ? "not set" : formatAuDate(dueAt)})`,
    line !== undefined && hoursOf(panel, line) !== null ? null : "the first week's hours",
  ].filter((b): b is string => b !== null);
  return { enabled: blockers.length === 0, blockers };
}

function hoursEditor(panel: BillPanel): BalanceModel["hours"] {
  const line = firstLineOf(panel);
  if (panel.bill === null || isApproved(panel.bill) || line === undefined) return null;
  const mode = panel.firstWeek?.invoice.status === "found" ? "edit" : "enter";
  return { mode, current: hoursOf(panel, line)?.hours ?? null };
}

const FAILURE_WORDS: Readonly<Record<string, string>> = {
  authentication_required: "Charge failed — your bank needs you to confirm",
  card_declined: "Charge failed — card declined",
};

function statusOf(bill: Bill): string | null {
  switch (bill.chargeState) {
    case "charging":
      return "Charging…";
    case "paid":
      return `Paid ${formatPence(bill.paidPence ?? bill.duePence ?? 0)} · ${formatAuDate(bill.paidAt)}`;
    case "closed":
      return `Closed at ${ZERO} · ${formatAuDate(bill.closedAt ?? bill.paidAt)}`;
    case "failed":
    case "link":
      if (bill.failureReason !== null) return FAILURE_WORDS[bill.failureReason];
      return bill.chargeState === "failed" ? "Charge failed" : "Payment link emailed";
    default:
      return bill.duePence === 0 && bill.owedBackPence === 0 ? "Nothing to charge — no fee" : null;
  }
}

const EMAIL_LINK = { kind: "email_link", label: "Email payment link" } as const;
const RESEND_LINK = { kind: "resend_link", label: "Resend link" } as const;

function actionOf(bill: Bill, card: BillPanel["card"]): BalanceModel["action"] {
  const state = bill.chargeState;
  if (bill.duePence === null || bill.paidAt !== null || state === "charging" || state === "paid" || state === "closed") return null;
  if (bill.duePence === 0) return { kind: "close_zero", label: `Close bill at ${ZERO}` };
  if (state === "failed" || state === "link") return bill.linkSentAt !== null ? RESEND_LINK : EMAIL_LINK;
  return card === null ? EMAIL_LINK : { kind: "charge", label: `Charge ${formatPence(bill.duePence)} to saved card (${cardDots(card)})` };
}

function linkNoteOf(bill: Bill): string | null {
  if (bill.linkSentAt === null) return null;
  return `Link emailed ${formatDayTime(bill.linkSentAt)}${bill.linkSendCount > 1 ? ` · ${bill.linkSendCount} times` : ""}`;
}

const CHECK_NOTES: Readonly<Record<string, string>> = {
  error: "Couldn't check Stripe just now — this may be behind. Reload to try again.",
  released: "A charge that never reached Stripe was released.",
};

function notesOf(view: BillView): readonly string[] {
  const { bill, currentPlacementId } = view.panel;
  const confirmedName = nameOf(view, view.confirmedNannyId)?.full ?? "the confirmed nanny";
  const notCovered = isApproved(bill) && bill.confirmedPlacementId !== null && currentPlacementId !== null && currentPlacementId !== bill.confirmedPlacementId
    ? `First week not covered — ${confirmedName} was confirmed on ${formatAuDate(bill.approvedAt)}` : null;
  const noEstimate = bill !== null && !isApproved(bill) && bill.estimateSentAt === null ? "No estimate email was sent." : null;
  return [CHECK_NOTES[view.check] ?? null, noEstimate, notCovered].filter((n): n is string => n !== null);
}

/** A bill an old Checkout link paid (`dfy-webhook.ts`; plan 07 §14): `bill_paid_at` set, but no charge of the panel's. */
function paidByLink(bill: Bill | null): string | null {
  if (bill === null || bill.paidAt === null || bill.chargeState === "paid" || bill.chargeState === "closed") return null;
  return `Paid by link · ${formatAuDate(bill.paidAt)}`;
}

function approvedParts(view: BillView): Pick<BalanceModel, "confirmed" | "status" | "linkNote" | "action" | "owedBack"> {
  const bill = view.panel.bill;
  if (!isApproved(bill)) return { confirmed: null, status: null, linkNote: null, action: null, owedBack: null };
  const nanny = nameOf(view, view.confirmedNannyId);
  const owed = bill.owedBackPence ?? 0;
  return {
    confirmed: nanny ? `Confirmed nanny: ${nanny.full} · ${formatAuDate(bill.approvedAt)}` : null,
    status: statusOf(bill),
    linkNote: linkNoteOf(bill),
    action: actionOf(bill, view.panel.card),
    owedBack: owed > 0 ? { text: `${formatPence(owed)} owed back — refund by hand`, href: GUARANTEES_HREF } : null,
  };
}

/** Everything the Bill panel shows, for this view at `nowMs`. */
export function buildBalanceModel(view: BillView, nowMs: number): BalanceModel {
  const { panel } = view;
  const terms = panel.bill?.terms ?? currentTerms();
  const open = !isApproved(panel.bill) && panel.bill?.paidAt == null;
  const dueAt = panel.paymentDueAt === null ? null : Date.parse(panel.paymentDueAt);
  const checkins = checkinsOf(panel);
  const parts = approvedParts(view);
  return {
    lines: linesOf(view, terms),
    total: totalOf(view, terms),
    notes: notesOf(view),
    dueBadge: open && panel.bill !== null && dueAt !== null && dueAt <= nowMs,
    checkinFrom: open && panel.bill !== null && dueAt !== null && dueAt > nowMs ? `Check-in from ${formatAuDate(panel.paymentDueAt)}` : null,
    checkins,
    hours: hoursEditor(panel),
    canAddGoodwill: panel.isDfy && open,
    approve: approveOf(view, nowMs, checkins),
    ...parts,
    status: paidByLink(panel.bill) ?? parts.status,
  };
}

// ── what an action's answer says ──

const MESSAGES: Readonly<Record<string, string>> = {
  balance_disabled: "The bill is switched off.",
  not_admin: "Only an admin can do this.",
  invalid: "That didn't look right — check it and try again.",
  error: "Something went wrong — try again.",
  approved: "The bill is approved — its lines are locked.",
  not_dfy: "This family isn't done-for-you.",
  invoice_found: "The first-week invoice is in — use Edit hours, with a reason.",
  already: "That's already done.",
  no_placement: "There's no current placement to check in on.",
  not_due: "The check-in isn't due yet.",
  checkins_missing: "Both check-ins are needed first.",
  hours_missing: "The first week needs its hours first.",
  try_again: "Could not start the charge — try again",
  not_recorded: "Stripe answered, but the result wasn't recorded — reload in a minute.",
  mismatch: "The payment amount doesn't match the bill — nothing was charged.",
  in_flight: "A charge is already running.",
  no_card: "There's no saved card — email the payment link.",
  nothing_due: "There's nothing to charge.",
  not_approved: "Approve the bill first.",
  not_zero: "There's still an amount to charge.",
  no_email: "She has no usable email address.",
  email_failed: "The email didn't send — try again.",
  code_changed: "Another send got there first, so this email's link won't work — press Resend link.",
  not_counted: "The link was emailed, but not counted — reload.",
};

/** A refusal code in plain words; an unknown code reads as "try again". */
export function balanceMessage(code: string): string {
  return MESSAGES[code] ?? MESSAGES.error;
}

/** Any bill action's answer, as the panel reads it. */
export type BalanceActionAnswer =
  | { readonly ok: false; readonly error: string }
  | { readonly ok: true; readonly email?: string; readonly status?: string; readonly [key: string]: unknown };

/** What to tell BAI after an action; null when the refreshed panel says it all. */
export function resultNotice(answer: BalanceActionAnswer): string | null {
  if (!answer.ok) return balanceMessage(answer.error);
  if (answer.status === "processing") return "Stripe is still working on it — reload in a minute.";
  if (answer.status === "failed") return answer.email === "sent" ? null : "The charge failed and the payment link email didn't go — use Email payment link.";
  if (answer.email === "no_email") return "Approved. The bill email didn't go: she has no usable email address.";
  if (answer.email === "failed") return "Approved. The bill email didn't go — check the bill and email her.";
  return null;
}
