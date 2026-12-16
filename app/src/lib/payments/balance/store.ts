/**
 * Amendment 22's bill functions, typed (plan 07 R3, §6). The functions are the only writers of a bill; nothing here
 * writes a table itself.
 *
 * - Each wrapper sends the function's exact parameter names and checks its input before any call (`invalid`).
 * - Every reply is zod-parsed into a closed, frozen union; an RPC error, a throw or a reply that doesn't fit is
 *   `error`, logged by code only. Nothing here throws.
 * - BAI's acts take an `AdminProof`; the actor is the proof's user. A look-alike proof is `invalid` before any call.
 * - The system's steps (the placement hook, the charge's intent and the webhook's result) take no proof.
 * - Server-only, deliberately NOT `"use server"` (`src/lib/invite/mint.ts:1-9`).
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { z } from "zod";
import { isAdminProof, type AdminProof } from "@/lib/calls/admin-proof";
import { callRpc, logFailure, type AdminClient } from "@/lib/cohorts/db";
import { isDepositCode, isUuid } from "@/lib/deposit/code";
import { isBillHours } from "./calc";
import { termsOf, type BillTerms } from "./terms";

const NOTE_MAX = 500;
const INVOICE_NUMBERS_MAX = 20;
const INVOICE_NUMBER_MAX = 64;
const STRIPE_ID_MAX = 255;
const PAYMENT_INTENT_RE = /^pi_[A-Za-z0-9_]{1,252}$/;

const INVALID = Object.freeze({ status: "invalid" } as const);
const ERROR = Object.freeze({ status: "error" } as const);
type Invalid = typeof INVALID;
type Failed = Invalid | typeof ERROR;

// ── input and reply helpers ──

const isWholePence = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isStripeId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= STRIPE_ID_MAX;

/** A trimmed note of 1–500 characters, or null when it isn't one. */
function noteOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= NOTE_MAX ? trimmed : null;
}

/** An optional note: null/blank → null; otherwise trimmed and ≤ 500, or `false` when too long or not text. */
function optionalNoteOf(value: unknown): string | null | false {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return trimmed.length <= NOTE_MAX ? trimmed : false;
}

/** Parse a reply with the first reader that fits; nothing fits → `error`, logged. */
function parseReply<T>(fn: string, data: unknown, readers: ReadonlyArray<(d: unknown) => T | null>): T | typeof ERROR {
  for (const read of readers) {
    const value = read(data);
    if (value !== null) return Object.freeze(value);
  }
  logFailure(fn, { code: "unexpected_reply" });
  return ERROR;
}

const via = <S extends z.ZodType, T>(schema: S, map: (v: z.infer<S>) => T | null) => (d: unknown): T | null => {
  const parsed = schema.safeParse(d);
  return parsed.success ? map(parsed.data) : null;
};

const statusOnly = <S extends string>(statuses: readonly [S, ...S[]]) =>
  via(z.object({ status: z.enum(statuses) }), (v) => ({ status: v.status }));

async function run<T>(admin: AdminClient, fn: string, args: Readonly<Record<string, unknown>>, readers: ReadonlyArray<(d: unknown) => T | null>): Promise<T | typeof ERROR> {
  const called = await callRpc(admin, fn, args);
  return called.ok ? parseReply(fn, called.value, readers) : ERROR;
}

const uuid = z.string().refine(isUuid);
const pence = z.number().int().min(0);

// ── the placement hook's steps (no proof) ──

export interface FirstWeekRequest {
  readonly parentUserId: string;
  readonly placementId: string;
  /** Today's terms; the bill keeps its own copy from the day it opens. */
  readonly terms: BillTerms;
}

export type FirstWeekResult =
  | { readonly status: "created"; readonly lineId: string; readonly terms: BillTerms }
  | { readonly status: "exists"; readonly lineId: string }
  | { readonly status: "confirmed"; readonly confirmedPlacementId: string | null }
  | { readonly status: "not_dfy" }
  | Failed;

function isTerms(t: BillTerms): boolean {
  return isWholePence(t.feePence) && isWholePence(t.flatHourlyPence) && typeof t.maxHours === "number"
    && Number.isFinite(t.maxHours) && t.maxHours > 0 && t.maxHours <= 168 && Number.isInteger(t.maxHours * 10);
}

const createdReply = z.object({ status: z.literal("created"), line_id: uuid, fee_pence: z.unknown(), flat_hourly_pence: z.unknown(), max_hours: z.unknown() });

/** The first-week line for a new placement (`bill_add_first_week`); the bill's terms are copied on its first line. */
export async function addFirstWeek(admin: AdminClient, req: FirstWeekRequest): Promise<FirstWeekResult> {
  if (!isUuid(req.parentUserId) || !isUuid(req.placementId) || !isTerms(req.terms)) return INVALID;
  const args = {
    p_parent: req.parentUserId, p_placement: req.placementId, p_fee_pence: req.terms.feePence,
    p_flat_hourly_pence: req.terms.flatHourlyPence, p_max_hours: req.terms.maxHours,
  };
  return run<FirstWeekResult>(admin, "bill_add_first_week", args, [
    via(createdReply, (v) => {
      const terms = termsOf(v);
      return terms === null ? null : { status: "created", lineId: v.line_id, terms };
    }),
    via(z.object({ status: z.literal("exists"), line_id: uuid }), (v) => ({ status: "exists", lineId: v.line_id })),
    via(z.object({ status: z.literal("confirmed"), confirmed_placement_id: uuid.nullable() }), (v) => ({
      status: "confirmed", confirmedPlacementId: v.confirmed_placement_id,
    })),
    statusOnly(["not_dfy", "invalid"]),
  ]);
}

export type EstimateSentResult = { readonly status: "claimed" | "already" } | Failed;

/** Claims the one estimate email (`bill_mark_estimate_sent`): claimed → send it; already → don't. */
export async function markEstimateSent(admin: AdminClient, parentUserId: string): Promise<EstimateSentResult> {
  if (!isUuid(parentUserId)) return INVALID;
  return run<EstimateSentResult>(admin, "bill_mark_estimate_sent", { p_parent: parentUserId }, [statusOnly(["claimed", "already", "invalid"])]);
}

// ── BAI's line acts ──

export interface GoodwillRequest {
  readonly parentUserId: string;
  readonly pence: number;
  readonly note: string;
  readonly nannyId: string | null;
}

export type GoodwillResult = { readonly status: "added"; readonly lineId: string } | { readonly status: "approved" | "not_dfy" } | Failed;

/** A goodwill line, before approval only (`bill_add_goodwill`). */
export async function addGoodwill(proof: AdminProof, admin: AdminClient, req: GoodwillRequest): Promise<GoodwillResult> {
  const note = noteOf(req.note);
  if (!isAdminProof(proof) || !isUuid(req.parentUserId) || !isWholePence(req.pence) || req.pence === 0 || note === null
    || (req.nannyId !== null && !isUuid(req.nannyId))) {
    return INVALID;
  }
  const args = { p_parent: req.parentUserId, p_pence: req.pence, p_note: note, p_nanny: req.nannyId, p_actor: proof.userId };
  return run<GoodwillResult>(admin, "bill_add_goodwill", args, [
    via(z.object({ status: z.literal("added"), line_id: uuid }), (v) => ({ status: "added", lineId: v.line_id })),
    statusOnly(["approved", "not_dfy", "invalid"]),
  ]);
}

export type RemoveLineResult = { readonly status: "removed" | "approved" } | Failed;

/** Removes a goodwill line, before approval only (`bill_remove_line`); a second remove is still `removed`. */
export async function removeLine(proof: AdminProof, admin: AdminClient, req: { readonly parentUserId: string; readonly lineId: string }): Promise<RemoveLineResult> {
  if (!isAdminProof(proof) || !isUuid(req.parentUserId) || !isUuid(req.lineId)) return INVALID;
  const args = { p_parent: req.parentUserId, p_line: req.lineId, p_actor: proof.userId };
  return run<RemoveLineResult>(admin, "bill_remove_line", args, [statusOnly(["removed", "approved", "invalid"])]);
}

export interface SetHoursRequest {
  readonly parentUserId: string;
  readonly hours: number;
  /** `edited` overrides 06's invoice and needs a reason; `hand` is BAI's entry with no invoice. */
  readonly source: "edited" | "hand";
  readonly reason: string | null;
}

export type SetHoursResult = { readonly status: "set" | "approved" } | Failed;

/** The first week's hours, before approval (`bill_set_hours`). */
export async function setHours(proof: AdminProof, admin: AdminClient, req: SetHoursRequest): Promise<SetHoursResult> {
  const reason = optionalNoteOf(req.reason);
  if (!isAdminProof(proof) || !isUuid(req.parentUserId) || !isBillHours(req.hours) || (req.source !== "edited" && req.source !== "hand")
    || reason === false || (req.source === "edited" && reason === null)) {
    return INVALID;
  }
  const args = { p_parent: req.parentUserId, p_hours: req.hours, p_source: req.source, p_reason: reason, p_actor: proof.userId };
  return run<SetHoursResult>(admin, "bill_set_hours", args, [statusOnly(["set", "approved", "invalid"])]);
}

export type CheckinSide = "family" | "nanny" | "not_happy";

export interface CheckinRequest {
  readonly parentUserId: string;
  readonly side: CheckinSide;
  readonly note: string | null;
}

export type CheckinResult = { readonly status: "recorded"; readonly checkinId: string } | { readonly status: "already" | "no_placement" } | Failed;

const SIDES: readonly string[] = ["family", "nanny", "not_happy"];

/** A check-in for her current placement (`bill_record_checkin`): family and nanny once each; not_happy any number. */
export async function recordCheckin(proof: AdminProof, admin: AdminClient, req: CheckinRequest): Promise<CheckinResult> {
  const note = optionalNoteOf(req.note);
  if (!isAdminProof(proof) || !isUuid(req.parentUserId) || !SIDES.includes(req.side) || note === false) return INVALID;
  const args = { p_parent: req.parentUserId, p_side: req.side, p_note: note, p_actor: proof.userId };
  return run<CheckinResult>(admin, "bill_record_checkin", args, [
    via(z.object({ status: z.literal("recorded"), checkin_id: uuid }), (v) => ({ status: "recorded", checkinId: v.checkin_id })),
    statusOnly(["already", "no_placement", "invalid"]),
  ]);
}

// ── approval ──

export interface ApproveRequest {
  readonly parentUserId: string;
  /** 06's invoice hours for the first week, when there is an invoice; BAI's edit or entry wins over them. */
  readonly invoiceHours: number | null;
  readonly invoiceNumbers: readonly string[] | null;
}

export type ApproveResult =
  | {
      readonly status: "approved";
      readonly duePence: number;
      readonly owedBackPence: number;
      readonly firstWeekPence: number;
      readonly confirmedPlacementId: string | null;
    }
  | { readonly status: "already" | "not_due" | "checkins_missing" | "hours_missing" }
  | Failed;

function isInvoiceNumbers(v: readonly string[] | null): boolean {
  return v === null || (Array.isArray(v) && v.length <= INVOICE_NUMBERS_MAX
    && v.every((n) => typeof n === "string" && n.length >= 1 && n.length <= INVOICE_NUMBER_MAX));
}

const approvedReply = z.object({
  status: z.literal("approved"), due_pence: pence, owed_back_pence: pence, first_week_pence: pence, confirmed_placement_id: uuid.nullable(),
});

/** Freezes the bill (`bill_approve`): the hours, the amounts and the confirmed placement. */
export async function approveBill(proof: AdminProof, admin: AdminClient, req: ApproveRequest): Promise<ApproveResult> {
  if (!isAdminProof(proof) || !isUuid(req.parentUserId) || (req.invoiceHours !== null && !isBillHours(req.invoiceHours))
    || !isInvoiceNumbers(req.invoiceNumbers)) {
    return INVALID;
  }
  const args = { p_parent: req.parentUserId, p_invoice_hours: req.invoiceHours, p_invoice_numbers: req.invoiceNumbers, p_actor: proof.userId };
  return run<ApproveResult>(admin, "bill_approve", args, [
    via(approvedReply, (v) => ({
      status: "approved", duePence: v.due_pence, owedBackPence: v.owed_back_pence, firstWeekPence: v.first_week_pence,
      confirmedPlacementId: v.confirmed_placement_id,
    })),
    statusOnly(["already", "not_due", "checkins_missing", "hours_missing", "invalid"]),
  ]);
}

// ── the charge and the link ──

export type ClaimKind = "charge" | "link";

export interface ClaimedBill {
  readonly billId: string;
  readonly duePence: number;
  readonly customerId: string | null;
  readonly paymentMethodId: string | null;
  readonly card: { readonly brand: string; readonly last4: string } | null;
  readonly paymentIntentId: string | null;
}

export type ClaimResult =
  | ({ readonly status: "charging" | "claimed" } & ClaimedBill)
  | { readonly status: "in_flight" | "already" | "no_card" | "nothing_due" | "not_approved" }
  | Failed;

const claimedReply = z.object({
  status: z.enum(["charging", "claimed"]), bill_id: uuid, due_pence: pence, customer_id: z.string().min(1).nullable(),
  payment_method_id: z.string().min(1).nullable(), card_brand: z.string().min(1).nullable(), card_last4: z.string().min(1).nullable(),
  payment_intent_id: z.string().min(1).nullable(),
});

function claimedOf(v: z.infer<typeof claimedReply>): ClaimResult {
  const card = v.card_brand !== null && v.card_last4 !== null ? Object.freeze({ brand: v.card_brand, last4: v.card_last4 }) : null;
  return {
    status: v.status, billId: v.bill_id, duePence: v.due_pence, customerId: v.customer_id, paymentMethodId: v.payment_method_id,
    card, paymentIntentId: v.payment_intent_id,
  };
}

/** One charge or link at a time (`bill_claim`): `charge` → charging; `link` → claimed (no write). */
export async function claimBill(proof: AdminProof, admin: AdminClient, req: { readonly parentUserId: string; readonly kind: ClaimKind }): Promise<ClaimResult> {
  if (!isAdminProof(proof) || !isUuid(req.parentUserId) || (req.kind !== "charge" && req.kind !== "link")) return INVALID;
  const args = { p_parent: req.parentUserId, p_kind: req.kind, p_actor: proof.userId };
  return run<ClaimResult>(admin, "bill_claim", args, [
    via(claimedReply, claimedOf),
    statusOnly(["in_flight", "already", "no_card", "nothing_due", "not_approved", "invalid"]),
  ]);
}

export interface StoreIntentRequest {
  readonly parentUserId: string;
  readonly paymentIntentId: string;
  /** Stripe Tax's calculation and its expiry: both or neither. */
  readonly taxCalculationId: string | null;
  readonly taxExpiresAt: Date | null;
}

export type StoreIntentResult = { readonly status: "stored" | "conflict"; readonly paymentIntentId: string } | Failed;

function isValidDate(v: unknown): v is Date {
  return v instanceof Date && Number.isFinite(v.getTime());
}

/** Stores the bill's one PaymentIntent before any money moves (`bill_store_intent`). */
export async function storeIntent(admin: AdminClient, req: StoreIntentRequest): Promise<StoreIntentResult> {
  const taxOk = req.taxCalculationId === null
    ? req.taxExpiresAt === null
    : isStripeId(req.taxCalculationId) && isValidDate(req.taxExpiresAt);
  if (!isUuid(req.parentUserId) || typeof req.paymentIntentId !== "string" || !PAYMENT_INTENT_RE.test(req.paymentIntentId) || !taxOk) {
    return INVALID;
  }
  const args = {
    p_parent: req.parentUserId, p_payment_intent: req.paymentIntentId, p_tax_calculation: req.taxCalculationId,
    p_tax_expires_at: req.taxExpiresAt === null ? null : req.taxExpiresAt.toISOString(),
  };
  return run<StoreIntentResult>(admin, "bill_store_intent", args, [
    via(z.object({ status: z.enum(["stored", "conflict"]), payment_intent_id: z.string().min(1) }), (v) => ({
      status: v.status, paymentIntentId: v.payment_intent_id,
    })),
    statusOnly(["invalid"]),
  ]);
}

export type ReleaseResult = { readonly status: "released" | "not_charging" } | Failed;

/** Gives back a charge claim when no money moved (`bill_release_claim`). */
export async function releaseClaim(proof: AdminProof, admin: AdminClient, parentUserId: string): Promise<ReleaseResult> {
  if (!isAdminProof(proof) || !isUuid(parentUserId)) return INVALID;
  return run<ReleaseResult>(admin, "bill_release_claim", { p_parent: parentUserId, p_actor: proof.userId }, [
    statusOnly(["released", "not_charging", "invalid"]),
  ]);
}

export type FailureReason = "authentication_required" | "card_declined";

export type ResultRequest =
  | { readonly paymentIntentId: string; readonly outcome: "succeeded"; readonly amountPence: number; readonly reason: null }
  | { readonly paymentIntentId: string; readonly outcome: "failed"; readonly amountPence: number; readonly reason: FailureReason };

export type RecordResultResult =
  | { readonly status: "paid" | "failed"; readonly parentUserId: string }
  | { readonly status: "already" | "unknown_intent" | "amount_mismatch" }
  | Failed;

const REASONS: readonly unknown[] = ["authentication_required", "card_declined"];

function isResultRequest(req: ResultRequest): boolean {
  const reasonOk = req.outcome === "succeeded" ? req.reason === null : req.outcome === "failed" && REASONS.includes(req.reason);
  return isStripeId(req.paymentIntentId) && isWholePence(req.amountPence) && reasonOk;
}

/** The webhook's result for a marked PaymentIntent (`bill_record_result`); the amount is what Stripe reports. */
export async function recordResult(admin: AdminClient, req: ResultRequest): Promise<RecordResultResult> {
  if (!isResultRequest(req)) return INVALID;
  const args = { p_payment_intent: req.paymentIntentId, p_outcome: req.outcome, p_amount: req.amountPence, p_reason: req.reason };
  return run<RecordResultResult>(admin, "bill_record_result", args, [
    via(z.object({ status: z.enum(["paid", "failed"]), parent_user_id: uuid }), (v) => ({ status: v.status, parentUserId: v.parent_user_id })),
    statusOnly(["already", "unknown_intent", "amount_mismatch", "invalid"]),
  ]);
}

export type LinkSentResult =
  | { readonly status: "sent"; readonly code: string; readonly count: number }
  | { readonly status: "already" | "not_approved" | "nothing_due" | "in_flight" }
  | Failed;

/** Records a payment-link email (`bill_link_sent`): the first send stores the code; later sends reuse it. */
export async function linkSent(proof: AdminProof, admin: AdminClient, req: { readonly parentUserId: string; readonly code: string }): Promise<LinkSentResult> {
  if (!isAdminProof(proof) || !isUuid(req.parentUserId) || !isDepositCode(req.code)) return INVALID;
  const args = { p_parent: req.parentUserId, p_code: req.code, p_actor: proof.userId };
  return run<LinkSentResult>(admin, "bill_link_sent", args, [
    via(z.object({ status: z.literal("sent"), code: z.string().refine(isDepositCode), count: z.number().int().min(1) }), (v) => ({
      status: "sent", code: v.code, count: v.count,
    })),
    statusOnly(["already", "not_approved", "nothing_due", "in_flight", "invalid"]),
  ]);
}

export type CloseResult =
  | { readonly status: "closed"; readonly owedBackPence: number }
  | { readonly status: "already" | "not_approved" | "not_zero" }
  | Failed;

/** Closes an approved bill with nothing due (`bill_close`); any amount owed back is shown, never paid here. */
export async function closeBill(proof: AdminProof, admin: AdminClient, parentUserId: string): Promise<CloseResult> {
  if (!isAdminProof(proof) || !isUuid(parentUserId)) return INVALID;
  return run<CloseResult>(admin, "bill_close", { p_parent: parentUserId, p_actor: proof.userId }, [
    via(z.object({ status: z.literal("closed"), owed_back_pence: pence }), (v) => ({ status: "closed", owedBackPence: v.owed_back_pence })),
    statusOnly(["already", "not_approved", "not_zero", "invalid"]),
  ]);
}
