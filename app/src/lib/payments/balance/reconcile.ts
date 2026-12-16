/**
 * The panel's check with Stripe (07a §10 handoff 1; the coordinator's H1 ruling, 2026-12-16T14:55+11:00). The route's
 * ledger can answer a redelivered event as a duplicate after a throw, so 07 never relies on the webhook alone: before
 * the Bill panel shows, this asks Stripe.
 *
 * - A stored PaymentIntent on a bill that is not paid or closed (whatever its state: `charging`, `failed`, `link`, or
 *   none) is retrieved, and a result Stripe shows is recorded through `recordResult` (succeeded → paid; a failed
 *   attempt → failed). Nothing is emailed here (R7): a recorded failure shows "Email payment link" on the panel.
 * - A `charging` claim is released (`bill_release_claim`) only when Stripe shows no attempt (or no intent was ever
 *   stored) and the claim, and the intent, are over 10 minutes old, so a charge still running is never released.
 *   A release only lets BAI press Charge again; the retry re-confirms the same intent (R4, R6).
 * - Never throws. A failed read, Stripe unreachable or a record that fails → `error`, logged by code only; the panel
 *   still shows the stored state.
 *
 * Server-only, deliberately NOT `"use server"`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import type Stripe from "stripe";
import { z } from "zod";
import type { AdminProof } from "@/lib/calls/admin-proof";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";
import { getStripeClient } from "@/lib/stripe/client";
import { stripeResultOf } from "./intent";
import { recordResult, releaseClaim } from "./store";

const LABEL = "balance.reconcile";
const MINUTES = 10;
const MS_PER_MINUTE = 60_000;
const MS_PER_SECOND = 1000;

/** A claim (and its intent) older than this, with no attempt at Stripe, is stuck. */
export const STALE_CLAIM_MS = MINUTES * MS_PER_MINUTE;

export type ReconcileOutcome = "none" | "paid" | "failed" | "released" | "unchanged" | "error";

const stateRow = z.object({
  bill_stripe_payment_intent_id: z.string().min(1).nullable(),
  bill_charge_state: z.enum(["charging", "failed", "link", "paid", "closed"]).nullable(),
  bill_paid_at: z.string().nullable(),
  updated_at: z.string(),
});
type StateRow = z.output<typeof stateRow>;

interface Check {
  readonly proof: AdminProof;
  readonly admin: AdminClient;
  readonly parentUserId: string;
  readonly now: Date;
}

const isStale = (atMs: number, now: Date): boolean => Number.isFinite(atMs) && now.getTime() - atMs > STALE_CLAIM_MS;

async function readState(admin: AdminClient, parentUserId: string): Promise<StateRow | null | "error"> {
  const { data, error } = await admin.from("parent_subscriptions")
    .select("bill_stripe_payment_intent_id, bill_charge_state, bill_paid_at, updated_at").eq("parent_user_id", parentUserId).maybeSingle();
  if (error) {
    logFailure(LABEL, error);
    return "error";
  }
  if (data === null) return null;
  const parsed = stateRow.safeParse(data);
  if (!parsed.success) {
    logFailure(LABEL, { code: "unexpected_row" });
    return "error";
  }
  return parsed.data;
}

async function release(c: Check): Promise<ReconcileOutcome> {
  const released = await releaseClaim(c.proof, c.admin, c.parentUserId);
  if (released.status === "released") return "released";
  if (released.status === "not_charging") return "unchanged";
  logFailure(LABEL, { code: `release_${released.status}` });
  return "error";
}

async function recordStripe(c: Check, row: StateRow, pi: Stripe.PaymentIntent): Promise<ReconcileOutcome> {
  const result = stripeResultOf(pi);
  if (result === null) {
    const stuck = row.bill_charge_state === "charging" && pi.status !== "processing"
      && isStale(Date.parse(row.updated_at), c.now) && isStale(pi.created * MS_PER_SECOND, c.now);
    return stuck ? release(c) : "unchanged";
  }
  const recorded = await recordResult(c.admin, result);
  if (recorded.status === "paid" || recorded.status === "failed") return recorded.status;
  if (recorded.status === "already") return "unchanged";
  logFailure(LABEL, { code: `record_${recorded.status}` });
  return "error";
}

async function check(c: Check): Promise<ReconcileOutcome> {
  const row = await readState(c.admin, c.parentUserId);
  if (row === "error") return "error";
  if (row === null || row.bill_paid_at !== null || row.bill_charge_state === "paid" || row.bill_charge_state === "closed") return "none";
  const piId = row.bill_stripe_payment_intent_id;
  if (piId === null) {
    return row.bill_charge_state === "charging" && isStale(Date.parse(row.updated_at), c.now) ? release(c) : "none";
  }
  let pi: Stripe.PaymentIntent;
  try {
    pi = await getStripeClient().paymentIntents.retrieve(piId);
  } catch {
    logFailure(LABEL, { code: "retrieve_failed" });
    return "error";
  }
  return recordStripe(c, row, pi);
}

/** Records what Stripe says about the bill's stored intent, and releases a stuck claim. Never throws. */
export async function reconcileBill(proof: AdminProof, admin: AdminClient, parentUserId: string, now: Date): Promise<ReconcileOutcome> {
  if (!isUuid(parentUserId)) return "error";
  try {
    return await check({ proof, admin, parentUserId, now });
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return "error";
  }
}
