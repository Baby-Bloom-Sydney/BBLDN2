/**
 * The families' money read (plan 08 row `read-money.ts`, R3, R11–R13, R15; brief 08 §5). Server-only, deliberately
 * NOT `"use server"` (`src/lib/invite/mint.ts:1-9`). Read-only: it writes nothing and never calls Stripe.
 *
 * - An `AdminProof` first: without a real one it throws a TypeError before any read (06's readers' rule). The ids
 *   come from the server (the family it found, or the ledger's rows), never from a browser.
 * - Two reads, by ids in chunks of 100 (`allPagesByIds`): the `parent_subscriptions` rows (03's deposit, 07's bill
 *   columns) and the processed `refund_requests` rows. The refund amount is read from `approved_amount_aud_cents`,
 *   which holds pence in London (brief 08 §4 risk 2; the rename is clean-up's).
 * - Every row is zod-parsed. A failed read fails every family asked for; a row that doesn't fit fails its own family.
 *   A failed family shows "Could not read payments", never a zero figure. Logs carry codes only.
 *
 * BB-wave2-231126/b08, 2026-12-18.
 */

import { z } from "zod";
import { isAdminProof, type AdminProof } from "@/lib/calls/admin-proof";
import { instant } from "@/lib/calls/zod-parts";
import { allPagesByIds, logFailure, type AdminClient, type DbResult } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";
import { familyMoney, type FamilyMoney, type MoneyRow, type RefundRecord } from "./money";

export type MoneyRead = { readonly status: "ok"; readonly money: FamilyMoney } | { readonly status: "failed" };

const LABEL = "guarantees.money";
const FAILED: MoneyRead = Object.freeze({ status: "failed" });

const SUBSCRIPTION_COLUMNS = [
  "parent_user_id", "family_type", "deposit_pence", "deposit_paid_at", "deposit_refunded_at", "deposit_method",
  "deposit_stripe_payment_intent_id", "balance_pence", "bill_paid_at", "bill_charge_state", "bill_stripe_payment_intent_id",
  "bill_approved_at", "bill_confirmed_placement_id", "bill_owed_back_pence", "placement_id", "satisfaction_window_ends_at",
].join(", ");
const REFUND_COLUMNS = "parent_user_id, approved_amount_aud_cents, calculation_breakdown, refund_processed_at";

const id = z.string().refine(isUuid);
const pence = z.number().int().min(0);
const paymentId = z.string().min(1).nullable();

const subscriptionRow = z
  .object({
    parent_user_id: id, family_type: z.string().nullable(), deposit_pence: pence.nullable(), deposit_paid_at: instant.nullable(),
    deposit_refunded_at: instant.nullable(), deposit_method: z.enum(["card", "bank_transfer"]).nullable(),
    deposit_stripe_payment_intent_id: paymentId, balance_pence: pence.nullable(), bill_paid_at: instant.nullable(),
    bill_charge_state: z.enum(["charging", "failed", "link", "paid", "closed"]).nullable(), bill_stripe_payment_intent_id: paymentId,
    bill_approved_at: instant.nullable(), bill_confirmed_placement_id: id.nullable(), bill_owed_back_pence: pence.nullable(),
    placement_id: id.nullable(), satisfaction_window_ends_at: instant.nullable(),
  })
  .transform((r): MoneyRow => Object.freeze({
    parentUserId: r.parent_user_id, familyType: r.family_type, depositPence: r.deposit_pence, depositPaidAt: r.deposit_paid_at,
    depositRefundedAt: r.deposit_refunded_at, depositMethod: r.deposit_method, depositPaymentId: r.deposit_stripe_payment_intent_id,
    balancePence: r.balance_pence, billPaidAt: r.bill_paid_at, billChargeState: r.bill_charge_state,
    billPaymentId: r.bill_stripe_payment_intent_id, billApprovedAt: r.bill_approved_at,
    billConfirmedPlacementId: r.bill_confirmed_placement_id, billOwedBackPence: r.bill_owed_back_pence,
    placementId: r.placement_id, windowEndsAt: r.satisfaction_window_ends_at,
  }));

/** `calculation_breakdown` is jsonb of any shape: only a string payment id or source is taken from it. */
const textField = (value: unknown, key: string): string | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" && field.length > 0 ? field : null;
};

const refundRow = z
  .object({ parent_user_id: id, approved_amount_aud_cents: pence.nullable(), calculation_breakdown: z.unknown(), refund_processed_at: instant })
  .transform((r) => ({
    parentUserId: r.parent_user_id,
    record: Object.freeze({
      pence: r.approved_amount_aud_cents,
      processedAt: r.refund_processed_at,
      paymentIntentId: textField(r.calculation_breakdown, "payment_intent_id"),
      source: textField(r.calculation_breakdown, "source"),
    }) satisfies RefundRecord,
  }));

interface Sorted<T> {
  readonly byFamily: ReadonlyMap<string, readonly T[]>;
  readonly failed: ReadonlySet<string>;
}

const ownerOf = (raw: unknown): unknown => (typeof raw === "object" && raw !== null ? (raw as { parent_user_id?: unknown }).parent_user_id : undefined);

/** Parsed rows by family; a row that doesn't fit fails its family, or every family when its family can't be told. */
function sortRows<S extends z.ZodType, T>(label: string, rows: readonly unknown[], schema: S, pick: (parsed: z.output<S>) => [string, T], ids: ReadonlySet<string>): Sorted<T> | null {
  const byFamily = new Map<string, T[]>();
  const failed = new Set<string>();
  for (const raw of rows) {
    const parsed = schema.safeParse(raw);
    if (parsed.success) {
      const [family, value] = pick(parsed.data);
      byFamily.set(family, [...(byFamily.get(family) ?? []), value]);
      continue;
    }
    logFailure(label, { code: "unexpected_row" });
    const owner = ownerOf(raw);
    if (typeof owner !== "string" || !ids.has(owner)) return null;
    failed.add(owner);
  }
  return { byFamily, failed };
}

function readRows(admin: AdminClient, ids: readonly string[]): Promise<[DbResult<readonly unknown[]>, DbResult<readonly unknown[]>]> {
  return Promise.all([
    allPagesByIds(`${LABEL}.subscriptions`, ids, (chunk) => (from, to) =>
      admin.from("parent_subscriptions").select(SUBSCRIPTION_COLUMNS).in("parent_user_id", [...chunk])
        .order("parent_user_id", { ascending: true }).range(from, to)),
    allPagesByIds(`${LABEL}.refunds`, ids, (chunk) => (from, to) =>
      admin.from("refund_requests").select(REFUND_COLUMNS).in("parent_user_id", [...chunk]).not("refund_processed_at", "is", null)
        .order("refund_processed_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
  ]);
}

function moneyOf(id: string, subs: Sorted<MoneyRow>, refunds: Sorted<RefundRecord>): MoneyRead {
  if (subs.failed.has(id) || refunds.failed.has(id)) return FAILED;
  const rows = subs.byFamily.get(id) ?? [];
  if (rows.length > 1) {
    logFailure(LABEL, { code: "two_rows" });
    return FAILED;
  }
  const money = familyMoney(id, rows[0] ?? null, refunds.byFamily.get(id) ?? []);
  if (money === null) {
    logFailure(LABEL, { code: "odd_record" });
    return FAILED;
  }
  return Object.freeze({ status: "ok", money });
}

async function readAll(admin: AdminClient, ids: readonly string[]): Promise<ReadonlyMap<string, MoneyRead>> {
  const [subRows, refundRows] = await readRows(admin, ids);
  if (!subRows.ok || !refundRows.ok) return allFailed(ids);
  const asked = new Set(ids);
  const subs = sortRows(`${LABEL}.subscriptions`, subRows.value, subscriptionRow, (r) => [r.parentUserId, r], asked);
  const refunds = sortRows(`${LABEL}.refunds`, refundRows.value, refundRow, (r) => [r.parentUserId, r.record], asked);
  if (subs === null || refunds === null) return allFailed(ids);
  return new Map(ids.map((family) => [family, moneyOf(family, subs, refunds)]));
}

const allFailed = (ids: readonly string[]): ReadonlyMap<string, MoneyRead> => new Map(ids.map((family) => [family, FAILED]));

/** Each family's money, by user id. A TypeError without a real admin proof or with an id that isn't a user id. */
export async function readFamilyMoney(proof: AdminProof, admin: AdminClient, parentUserIds: readonly string[]): Promise<ReadonlyMap<string, MoneyRead>> {
  if (!isAdminProof(proof)) throw new TypeError("an admin proof is required (proveAdmin)");
  if (!parentUserIds.every(isUuid)) throw new TypeError("parentUserIds must be user ids");
  const ids = [...new Set(parentUserIds)];
  if (ids.length === 0) return new Map();
  try {
    return await readAll(admin, ids);
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return allFailed(ids);
  }
}
