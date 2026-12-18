/**
 * The family panel's read for the one-month guarantee (plan 08 row `read-panel.ts`, R4–R11, R13; brief 08 §0.3–§0.10).
 * Server-only, deliberately NOT `"use server"`. Read-only: it writes nothing, sends nothing and never calls Stripe.
 *
 * For the family the server found by email (never an id from a browser), each part ok or failed on its own:
 * - **money** (`readFamilyMoney`) and, from it, the server-built Stripe links (none for a bank-transfer deposit);
 * - **the guarantee month**: the current placement's first day (`start_date` as UTC midnight, else `hired_at`, as
 *   `dfy-access.ts` sets the window) to `satisfaction_window_ends_at`, open or closed; no placement → not started;
 * - **the confirmed nanny**: 07's frozen `bill_confirmed_placement_id`'s nanny, with `bill_approved_at`;
 * - **app access** (`requireFamilyAccess`; a refund never changes it);
 * - **evidence**: the current nanny's latest live invoice from 06 (`[]` with 06 off);
 * - **money back**: her G2 row (once per family) and what was refunded since it was recorded.
 * Money, the month, the confirmed nanny and evidence come from her subscription row, so they fail with it.
 *
 * BB-wave2-231126/b08, 2026-12-18.
 */

import { z } from "zod";
import { g2WindowState, type WindowState } from "@/app/admin/guarantees/rules";
import { isAdminProof, type AdminProof } from "@/lib/calls/admin-proof";
import { instant } from "@/lib/calls/zod-parts";
import { isLondonDate } from "@/lib/cohorts/dates";
import { dbOk, DB_FAILED, logFailure, type AdminClient, type DbResult } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";
import { listFamilyInvoices, londonWeekStart } from "@/lib/invoices";
import { requireFamilyAccess } from "@/lib/payments/access-gate";
import type { StripeMode } from "@/types/payments";
import { g2RefundState, type FamilyMoney, type RefundState } from "./money";
import { nameOf, readNannyNames } from "./names";
import { readFamilyMoney } from "./read-money";
import { currentMode, paymentHref } from "./stripe-links";

export type Part<T> = { readonly ok: true; readonly value: T } | { readonly ok: false };

export type GuaranteeMonth =
  | { readonly status: "not_started" }
  | { readonly status: WindowState; readonly startAt: string | null; readonly endsAt: string | null };

export interface ConfirmedNanny {
  readonly nannyName: string;
  readonly approvedAt: string;
}

/** The current nanny's latest live invoice: its London week (Monday) and hours; null when she has none. */
export interface Evidence {
  readonly nannyName: string;
  readonly latest: { readonly weekStart: string; readonly hours: number } | null;
}

export interface MoneyBackRecord {
  readonly id: string;
  readonly amountPence: number;
  readonly recordedAt: string;
  /** Null when the money could not be read. */
  readonly refund: RefundState | null;
}

export interface StripeLinks {
  readonly mode: StripeMode | null;
  readonly deposit: string | null;
  readonly balance: string | null;
}

export interface FamilyPanel {
  readonly parentUserId: string;
  readonly money: Part<FamilyMoney>;
  readonly links: StripeLinks;
  readonly month: Part<GuaranteeMonth>;
  /** Null value: no nanny confirmed yet. */
  readonly confirmed: Part<ConfirmedNanny | null>;
  readonly access: Part<boolean>;
  /** Null value: no current nanny. */
  readonly evidence: Part<Evidence | null>;
  /** Null value: no money back recorded. */
  readonly moneyBack: Part<MoneyBackRecord | null>;
}

const LABEL = "guarantees.panel";
const FAILED_PART = Object.freeze({ ok: false } as const);
const part = <T>(value: T): Part<T> => Object.freeze({ ok: true, value });

const id = z.string().refine(isUuid);
const placementRows = z.array(z.object({ id, nanny_id: id, start_date: z.string().refine(isLondonDate).nullable(), hired_at: instant.nullable() }));
type Placement = z.output<typeof placementRows>[number];
const moneyBackRow = z.object({ id, paid_out_pence: z.number().int().min(0), recorded_at: instant });
type MoneyBackRow = z.output<typeof moneyBackRow>;

interface People {
  readonly placements: DbResult<ReadonlyMap<string, Placement>>;
  readonly names: DbResult<ReadonlyMap<string, string>>;
}

async function readPlacements(admin: AdminClient, ids: readonly string[]): Promise<DbResult<ReadonlyMap<string, Placement>>> {
  if (ids.length === 0) return dbOk(new Map());
  try {
    const { data, error } = await admin.from("nanny_placements").select("id, nanny_id, start_date, hired_at").in("id", [...ids]);
    const parsed = error ? null : placementRows.safeParse(data);
    if (parsed === null || !parsed.success) {
      logFailure(`${LABEL}.placements`, error ?? { code: "unexpected_row" });
      return DB_FAILED;
    }
    return dbOk(new Map(parsed.data.map((p) => [p.id, p])));
  } catch (thrown) {
    logFailure(`${LABEL}.placements`, thrown);
    return DB_FAILED;
  }
}

/** The current and confirmed placements, and their nannies' names. */
async function readPeople(proof: AdminProof, admin: AdminClient, money: FamilyMoney): Promise<People> {
  const ids = [...new Set([money.currentPlacementId, money.confirmed?.placementId ?? null].filter((v): v is string => v !== null))];
  const placements = await readPlacements(admin, ids);
  if (!placements.ok) return { placements, names: DB_FAILED };
  const names = await readNannyNames(proof, admin, [...new Set([...placements.value.values()].map((p) => p.nanny_id))]);
  return { placements, names };
}

const placementOf = (people: People, placementId: string): Placement | undefined =>
  people.placements.ok ? people.placements.value.get(placementId) : undefined;

function monthPart(money: FamilyMoney | null, people: People | null, nowMs: number): Part<GuaranteeMonth> {
  if (money === null || people === null) return FAILED_PART;
  if (money.currentPlacementId === null) return part({ status: "not_started" });
  const placement = placementOf(people, money.currentPlacementId);
  if (placement === undefined) return FAILED_PART;
  const startAt = placement.start_date === null ? placement.hired_at : new Date(`${placement.start_date}T00:00:00Z`).toISOString();
  return part({ status: g2WindowState(money.windowEndsAt, nowMs), startAt, endsAt: money.windowEndsAt });
}

function confirmedPart(money: FamilyMoney | null, people: People | null): Part<ConfirmedNanny | null> {
  if (money === null || people === null) return FAILED_PART;
  if (money.confirmed === null) return part(null);
  const placement = placementOf(people, money.confirmed.placementId);
  if (placement === undefined || !people.names.ok) return FAILED_PART;
  return part({ nannyName: nameOf(people.names.value, placement.nanny_id), approvedAt: money.confirmed.approvedAt });
}

async function evidencePart(proof: AdminProof, parentUserId: string, money: FamilyMoney | null, people: People | null): Promise<Part<Evidence | null>> {
  if (money === null || people === null) return FAILED_PART;
  if (money.currentPlacementId === null) return part(null);
  const placement = placementOf(people, money.currentPlacementId);
  if (placement === undefined || !people.names.ok) return FAILED_PART;
  try {
    const invoices = await listFamilyInvoices(proof, parentUserId);
    const latest = invoices.find((i) => i.nannyId === placement.nanny_id && i.status === "sent");
    return part({
      nannyName: nameOf(people.names.value, placement.nanny_id),
      latest: latest === undefined ? null : Object.freeze({ weekStart: londonWeekStart(latest.periodStart), hours: latest.hours }),
    });
  } catch (thrown) {
    logFailure(`${LABEL}.invoices`, thrown);
    return FAILED_PART;
  }
}

async function accessPart(parentUserId: string): Promise<Part<boolean>> {
  try {
    return part((await requireFamilyAccess(parentUserId)).hasAccess === true);
  } catch (thrown) {
    logFailure(`${LABEL}.access`, thrown);
    return FAILED_PART;
  }
}

async function readMoneyBack(admin: AdminClient, parentUserId: string): Promise<DbResult<MoneyBackRow | null>> {
  try {
    const { data, error } = await admin.from("guarantee_events").select("id, paid_out_pence, recorded_at")
      .eq("parent_user_id", parentUserId).eq("promise", "G2").maybeSingle();
    if (error) {
      logFailure(`${LABEL}.money_back`, error);
      return DB_FAILED;
    }
    if (data === null) return dbOk(null);
    const parsed = moneyBackRow.safeParse(data);
    if (parsed.success) return dbOk(parsed.data);
    logFailure(`${LABEL}.money_back`, { code: "unexpected_row" });
    return DB_FAILED;
  } catch (thrown) {
    logFailure(`${LABEL}.money_back`, thrown);
    return DB_FAILED;
  }
}

function moneyBackPart(row: DbResult<MoneyBackRow | null>, money: FamilyMoney | null): Part<MoneyBackRecord | null> {
  if (!row.ok) return FAILED_PART;
  if (row.value === null) return part(null);
  const { id: rowId, paid_out_pence: amountPence, recorded_at: recordedAt } = row.value;
  const refund = money === null ? null : g2RefundState(amountPence, recordedAt, money.refunds);
  return part(Object.freeze({ id: rowId, amountPence, recordedAt, refund }));
}

function linksOf(money: FamilyMoney | null): StripeLinks {
  const mode = currentMode();
  if (money === null) return Object.freeze({ mode, deposit: null, balance: null });
  const byBank = money.deposit.status === "paid" && money.deposit.method === "bank_transfer";
  return Object.freeze({
    mode,
    deposit: byBank ? null : paymentHref(mode, money.paymentIds.deposit),
    balance: paymentHref(mode, money.paymentIds.balance),
  });
}

/** The family panel. A TypeError without a real admin proof or a user id, before any read. */
export async function readFamilyPanel(proof: AdminProof, admin: AdminClient, parentUserId: string, nowMs: number = Date.now()): Promise<FamilyPanel> {
  if (!isAdminProof(proof)) throw new TypeError("an admin proof is required (proveAdmin)");
  if (!isUuid(parentUserId)) throw new TypeError("parentUserId must be a user id");
  const [moneyRead, access, moneyBackRead] = await Promise.all([
    readFamilyMoney(proof, admin, [parentUserId]),
    accessPart(parentUserId),
    readMoneyBack(admin, parentUserId),
  ]);
  const found = moneyRead.get(parentUserId);
  const money = found?.status === "ok" ? found.money : null;
  const people = money === null ? null : await readPeople(proof, admin, money);
  return Object.freeze({
    parentUserId,
    money: money === null ? FAILED_PART : part(money),
    links: linksOf(money),
    month: monthPart(money, people, nowMs),
    confirmed: confirmedPart(money, people),
    access,
    evidence: await evidencePart(proof, parentUserId, money, people),
    moneyBack: moneyBackPart(moneyBackRead, money),
  });
}
