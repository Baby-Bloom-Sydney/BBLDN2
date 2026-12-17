/**
 * The family's bill panel read (plan 07 row `read.ts`; brief §3, §5): everything 07b's panel shows, read once on the
 * server. Read-only. Server-only, deliberately NOT `"use server"` (`src/lib/invite/mint.ts:1-9`). It takes an
 * `AdminProof`, checked before any read, and the admin client (03's `readDepositPanel` pattern).
 *
 * - Her family row: the bill (its own terms, frozen amounts, charge state), the deposit and her current placement.
 *   The link code and the PaymentIntent id are not read into the panel: the server actions use them, not the page.
 * - The bill's live lines (not removed) and her check-ins, all pages; the saved card's brand and last four.
 * - The first week: the first-week line's placement, its start, `londonWeekStart(start)`, and 06's hours for that
 *   week (`getPlacementWeekHours`). An `InvoiceReadError` is `read_failed` (the panel says "enter the hours").
 * - Any other failed or malformed read fails the whole panel (`error`), logged by code only: it never shows a wrong
 *   state (03's rule).
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { z } from "zod";
import { isAdminProof, type AdminProof } from "@/lib/calls/admin-proof";
import { instant } from "@/lib/calls/zod-parts";
import { isLondonDate } from "@/lib/cohorts/dates";
import { allPages, dbOk, DB_FAILED, logFailure, type AdminClient, type DbResult } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";
import { getPlacementWeekHours, InvoiceReadError, londonWeekStart } from "@/lib/invoices";
import type { DepositState } from "./calc";
import type { CheckinSide, FailureReason } from "./store";
import { termsOf, type BillTerms } from "./terms";

export type ChargeState = "charging" | "failed" | "link" | "paid" | "closed";
export type HoursSource = "invoice" | "edited" | "hand";

export interface Bill {
  /** The family row's id (`parent_subscriptions.id`), the marker's value. */
  readonly id: string;
  readonly terms: BillTerms;
  readonly estimateSentAt: string | null;
  readonly approvedAt: string | null;
  readonly confirmedPlacementId: string | null;
  readonly duePence: number | null;
  readonly owedBackPence: number | null;
  readonly chargeState: ChargeState | null;
  readonly failureReason: FailureReason | null;
  readonly linkSentAt: string | null;
  readonly linkSendCount: number;
  readonly paidAt: string | null;
  readonly paidPence: number | null;
  readonly closedAt: string | null;
}

export interface BillLine {
  readonly id: string;
  readonly kind: "first_week" | "goodwill";
  readonly placementId: string | null;
  readonly nannyId: string | null;
  readonly hours: number | null;
  readonly hoursSource: HoursSource | null;
  readonly invoiceHours: number | null;
  readonly invoiceNumbers: readonly string[] | null;
  readonly editReason: string | null;
  readonly amountPence: number | null;
  readonly note: string | null;
  readonly createdAt: string;
}

export interface BillCheckin {
  readonly id: string;
  readonly placementId: string;
  readonly side: CheckinSide;
  readonly note: string | null;
  readonly recordedAt: string;
}

/** 06's hours for the first week: found, none yet (or 06 off), or the read failed ("enter the hours"). */
export type FirstWeekInvoice =
  | { readonly status: "found"; readonly hours: number; readonly numbers: readonly string[] }
  | { readonly status: "none" }
  | { readonly status: "read_failed" };

export interface FirstWeek {
  readonly placementId: string;
  readonly startDate: string;
  readonly weekStart: string;
  readonly invoice: FirstWeekInvoice;
}

export interface BillPanel {
  readonly parentUserId: string;
  readonly isDfy: boolean;
  readonly currentPlacementId: string | null;
  readonly paymentDueAt: string | null;
  readonly deposit: DepositState;
  /** Null until the first placement opens the bill (its terms are copied then). */
  readonly bill: Bill | null;
  readonly lines: readonly BillLine[];
  readonly checkins: readonly BillCheckin[];
  readonly card: { readonly brand: string; readonly last4: string } | null;
  readonly firstWeek: FirstWeek | null;
}

/** `value` null: she has no family row. */
export type BillPanelResult = { readonly ok: true; readonly value: BillPanel | null } | { readonly ok: false; readonly status: "invalid" | "error" };

const INVALID = Object.freeze({ ok: false, status: "invalid" } as const);
const ERROR = Object.freeze({ ok: false, status: "error" } as const);

const SUBSCRIPTION_COLUMNS = [
  "id", "family_type", "placement_id", "payment_due_at", "deposit_pence", "deposit_paid_at", "deposit_refunded_at",
  "bill_fee_pence", "bill_flat_hourly_pence", "bill_max_hours", "bill_estimate_sent_at", "bill_approved_at",
  "bill_confirmed_placement_id", "bill_due_pence", "bill_owed_back_pence", "bill_charge_state", "bill_failure_reason",
  "bill_link_sent_at", "bill_link_send_count", "bill_closed_at", "bill_paid_at", "balance_pence",
].join(", ");
const LINE_COLUMNS = "id, kind, placement_id, nanny_id, hours, hours_source, invoice_hours, invoice_numbers, edit_reason, amount_pence, note, created_at";
const CHECKIN_COLUMNS = "id, placement_id, side, note, recorded_at";
const MOST_HOURS = 168;

const id = z.string().refine(isUuid);
const pence = z.number().int().min(0);
/** Postgres `numeric` arrives as a JSON number, or as text from some clients. */
const hours = z
  .union([z.number(), z.string().regex(/^\d+(\.\d+)?$/).transform(Number)])
  .refine((n) => Number.isFinite(n) && n > 0 && n <= MOST_HOURS);

const subscriptionRow = z.object({
  id, family_type: z.string().nullable(), placement_id: id.nullable(), payment_due_at: instant.nullable(),
  deposit_pence: pence.nullable(), deposit_paid_at: instant.nullable(), deposit_refunded_at: instant.nullable(),
  bill_fee_pence: z.unknown(), bill_flat_hourly_pence: z.unknown(), bill_max_hours: z.unknown(),
  bill_estimate_sent_at: instant.nullable(), bill_approved_at: instant.nullable(), bill_confirmed_placement_id: id.nullable(),
  bill_due_pence: pence.nullable(), bill_owed_back_pence: pence.nullable(),
  bill_charge_state: z.enum(["charging", "failed", "link", "paid", "closed"]).nullable(),
  bill_failure_reason: z.enum(["authentication_required", "card_declined"]).nullable(),
  bill_link_sent_at: instant.nullable(), bill_link_send_count: z.number().int().min(0), bill_closed_at: instant.nullable(),
  bill_paid_at: instant.nullable(), balance_pence: pence.nullable(),
});
type SubscriptionRow = z.output<typeof subscriptionRow>;

const lineRow = z
  .object({
    id, kind: z.enum(["first_week", "goodwill"]), placement_id: id.nullable(), nanny_id: id.nullable(), hours: hours.nullable(),
    hours_source: z.enum(["invoice", "edited", "hand"]).nullable(), invoice_hours: hours.nullable(),
    invoice_numbers: z.array(z.string()).nullable(), edit_reason: z.string().nullable(), amount_pence: pence.nullable(),
    note: z.string().nullable(), created_at: instant,
  })
  .transform((r): BillLine => Object.freeze({
    id: r.id, kind: r.kind, placementId: r.placement_id, nannyId: r.nanny_id, hours: r.hours, hoursSource: r.hours_source,
    invoiceHours: r.invoice_hours, invoiceNumbers: r.invoice_numbers === null ? null : Object.freeze([...r.invoice_numbers]),
    editReason: r.edit_reason, amountPence: r.amount_pence, note: r.note, createdAt: r.created_at,
  }));

const checkinRow = z
  .object({ id, placement_id: id, side: z.enum(["family", "nanny", "not_happy"]), note: z.string().nullable(), recorded_at: instant })
  .transform((r): BillCheckin => Object.freeze({ id: r.id, placementId: r.placement_id, side: r.side, note: r.note, recordedAt: r.recorded_at }));

const cardRow = z
  .object({ brand: z.string().min(1).max(40), last4: z.string().regex(/^[0-9]{4}$/) })
  .transform((r) => Object.freeze({ brand: r.brand, last4: r.last4 }));

const placementRow = z.object({ id, start_date: z.string().refine(isLondonDate) });

interface Reply {
  readonly data: unknown;
  readonly error: { readonly message: string; readonly code?: string } | null;
}

/** One row (or none), parsed; a failed read or a row that doesn't fit is `DB_FAILED`, logged by code. */
async function readOne<S extends z.ZodType>(label: string, query: PromiseLike<Reply>, schema: S): Promise<DbResult<z.output<S> | null>> {
  const { data, error } = await query;
  if (error) {
    logFailure(label, error);
    return DB_FAILED;
  }
  if (data === null) return dbOk(null);
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    logFailure(label, { code: "unexpected_row" });
    return DB_FAILED;
  }
  return dbOk(parsed.data);
}

/** Every row of a paged read, each parsed; any that doesn't fit fails the read. */
async function readAll<S extends z.ZodType>(label: string, page: Parameters<typeof allPages>[1], schema: S): Promise<DbResult<readonly z.output<S>[]>> {
  const rows = await allPages(label, page);
  if (!rows.ok) return DB_FAILED;
  const parsed = z.array(schema).safeParse(rows.value);
  if (!parsed.success) {
    logFailure(label, { code: "unexpected_row" });
    return DB_FAILED;
  }
  return dbOk(Object.freeze(parsed.data));
}

/** The bill from her row: null with no terms copied; undefined when the copy is malformed. */
function billOf(r: SubscriptionRow): Bill | null | undefined {
  if (r.bill_fee_pence === null && r.bill_flat_hourly_pence === null && r.bill_max_hours === null) return null;
  const terms = termsOf({ fee_pence: r.bill_fee_pence, flat_hourly_pence: r.bill_flat_hourly_pence, max_hours: r.bill_max_hours });
  if (terms === null) return undefined;
  return Object.freeze({
    id: r.id, terms, estimateSentAt: r.bill_estimate_sent_at, approvedAt: r.bill_approved_at,
    confirmedPlacementId: r.bill_confirmed_placement_id, duePence: r.bill_due_pence, owedBackPence: r.bill_owed_back_pence,
    chargeState: r.bill_charge_state, failureReason: r.bill_failure_reason, linkSentAt: r.bill_link_sent_at,
    linkSendCount: r.bill_link_send_count, paidAt: r.bill_paid_at, paidPence: r.balance_pence, closedAt: r.bill_closed_at,
  });
}

interface Rest {
  readonly lines: readonly BillLine[];
  readonly checkins: readonly BillCheckin[];
  readonly card: BillPanel["card"];
}

async function readRest(admin: AdminClient, parentUserId: string, billId: string): Promise<Rest | null> {
  const [lines, checkins, card] = await Promise.all([
    readAll("balance.panel.lines", (from, to) =>
      admin.from("bill_lines").select(LINE_COLUMNS).eq("parent_subscription_id", billId).is("removed_at", null)
        .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to), lineRow),
    readAll("balance.panel.checkins", (from, to) =>
      admin.from("bill_checkins").select(CHECKIN_COLUMNS).eq("parent_subscription_id", billId)
        .order("recorded_at", { ascending: true }).order("id", { ascending: true }).range(from, to), checkinRow),
    readOne("balance.panel.card", admin.from("family_saved_cards").select("brand, last4").eq("parent_user_id", parentUserId).maybeSingle(), cardRow),
  ]);
  if (!lines.ok || !checkins.ok || !card.ok) return null;
  return { lines: lines.value, checkins: checkins.value, card: card.value };
}

/** 06's hours for the week; its read error is a flag, anything else throws on. */
async function invoiceFor(proof: AdminProof, placementId: string, weekStart: string): Promise<FirstWeekInvoice> {
  try {
    const week = await getPlacementWeekHours(proof, placementId, weekStart);
    if (week === null) return Object.freeze({ status: "none" });
    return Object.freeze({ status: "found", hours: week.hours, numbers: Object.freeze(week.invoices.map((i) => i.number)) });
  } catch (thrown) {
    if (!(thrown instanceof InvoiceReadError)) throw thrown;
    logFailure("balance.panel.invoice", thrown);
    return Object.freeze({ status: "read_failed" });
  }
}

/** The first week: none without a first-week line; `DB_FAILED` when its placement can't be read. */
async function readFirstWeek(proof: AdminProof, admin: AdminClient, lines: readonly BillLine[]): Promise<DbResult<FirstWeek | null>> {
  const placementId = lines.find((l) => l.kind === "first_week")?.placementId ?? null;
  if (placementId === null) return dbOk(null);
  const placement = await readOne("balance.panel.placement", admin.from("nanny_placements").select("id, start_date").eq("id", placementId).maybeSingle(), placementRow);
  if (!placement.ok) return DB_FAILED;
  if (placement.value === null) {
    logFailure("balance.panel.placement", { code: "missing_row" });
    return DB_FAILED;
  }
  const weekStart = londonWeekStart(placement.value.start_date);
  const invoice = await invoiceFor(proof, placementId, weekStart);
  return dbOk(Object.freeze({ placementId, startDate: placement.value.start_date, weekStart, invoice }));
}

function panelOf(parentUserId: string, r: SubscriptionRow, bill: Bill | null, rest: Rest, firstWeek: FirstWeek | null): BillPanel {
  return Object.freeze({
    parentUserId,
    isDfy: r.family_type === "dfy",
    currentPlacementId: r.placement_id,
    paymentDueAt: r.payment_due_at,
    deposit: Object.freeze({ depositPence: r.deposit_pence, depositPaid: r.deposit_paid_at !== null, depositRefunded: r.deposit_refunded_at !== null }),
    bill,
    lines: rest.lines,
    checkins: rest.checkins,
    card: rest.card,
    firstWeek,
  });
}

async function readPanel(proof: AdminProof, admin: AdminClient, parentUserId: string): Promise<BillPanelResult> {
  const row = await readOne("balance.panel.subscription", admin.from("parent_subscriptions").select(SUBSCRIPTION_COLUMNS).eq("parent_user_id", parentUserId).maybeSingle(), subscriptionRow);
  if (!row.ok) return ERROR;
  if (row.value === null) return Object.freeze({ ok: true, value: null });
  const bill = billOf(row.value);
  if (bill === undefined) {
    logFailure("balance.panel.subscription", { code: "unexpected_terms" });
    return ERROR;
  }
  const rest = await readRest(admin, parentUserId, row.value.id);
  if (rest === null) return ERROR;
  const firstWeek = await readFirstWeek(proof, admin, rest.lines);
  if (!firstWeek.ok) return ERROR;
  return Object.freeze({ ok: true, value: panelOf(parentUserId, row.value, bill, rest, firstWeek.value) });
}

/** The family's bill panel. `invalid` before any read without a real admin proof or a user id. */
export async function readBillPanel(proof: AdminProof, admin: AdminClient, parentUserId: string): Promise<BillPanelResult> {
  if (!isAdminProof(proof) || !isUuid(parentUserId)) return INVALID;
  try {
    return await readPanel(proof, admin, parentUserId);
  } catch (thrown) {
    logFailure("balance.panel", thrown);
    return ERROR;
  }
}
