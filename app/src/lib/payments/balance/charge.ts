/**
 * The charge flow (plan 07 row B4; brief §0.9–0.10, §3; R4, R6, R7; 07a handoffs 1, 2, H1 ruling).
 *
 * 1. `bill_claim('charge')` → `charging` (approved, due > 0, no charge started, a saved card), or its refusal.
 * 2. The bill's one PaymentIntent (`ensureBalanceIntent`): the stored one or a new one, its amount = `bill_due_pence`.
 *    One Stripe already shows a result for (an earlier attempt) is recorded as it stands, never confirmed again.
 * 3. `confirmOffSession` with the saved card and this press's own id in its key, then Stripe's own reply is recorded
 *    through `recordResult`:
 *    - succeeded → paid (the webhook is a second path; `already` is still paid);
 *    - a card error (402) → failed with its reason (R6), then the link flow's one email (R7);
 *    - processing → left `charging`; the panel's check (reconcile) records it later;
 *    - anything else → the intent is retrieved and what Stripe says is recorded; with no result, the claim is
 *      released and the answer is "Could not start the charge — try again". A retry re-confirms the same intent, with a
 *      new press id, so Stripe is asked again.
 * 4. A reply Stripe gave that the bill couldn't record → `not_recorded`, the claim kept: the panel's check records it
 *    on the next load. No email goes out for a failure that isn't recorded, so the panel's "Email payment link" stays
 *    the one way to send it.
 *
 * Never throws: an unexpected failure is `error`, logged by code only. Server-only, deliberately NOT `"use server"`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import type { AdminProof } from "@/lib/calls/admin-proof";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { getStripeClient } from "@/lib/stripe/client";
import { emailBillLink, type LinkOutcome } from "./email-link";
import { confirmOffSession, ensureBalanceIntent, stripeResultOf } from "./intent";
import { claimBill, recordResult, releaseClaim, type ClaimedBill, type FailureReason, type ResultRequest } from "./store";

const LABEL = "balance.charge";

export type ChargeRefusal = "in_flight" | "already" | "no_card" | "nothing_due" | "not_approved" | "invalid" | "error";

export type ChargeOutcome =
  | { readonly status: "paid"; readonly pence: number }
  | { readonly status: "failed"; readonly reason: FailureReason; readonly link: LinkOutcome }
  | { readonly status: "processing" | "try_again" | "not_recorded" | "mismatch" }
  | { readonly status: ChargeRefusal };

const REFUSALS: readonly string[] = ["in_flight", "already", "no_card", "nothing_due", "not_approved", "invalid", "error"];
const outcome = (status: "processing" | "try_again" | "not_recorded" | "mismatch" | ChargeRefusal): ChargeOutcome => ({ status }) as ChargeOutcome;

interface Charging {
  readonly proof: AdminProof;
  readonly admin: AdminClient;
  readonly parentUserId: string;
}

/** R6's last case: give the claim back (nothing moved), and say "try again". */
async function releaseAnd(c: Charging, answer: "try_again" | "mismatch"): Promise<ChargeOutcome> {
  const released = await releaseClaim(c.proof, c.admin, c.parentUserId);
  if (released.status !== "released") logFailure(LABEL, { code: `release_${released.status}` });
  return outcome(answer);
}

/** Records Stripe's result on the bill; a failure then sends the one email through the link flow. */
async function settle(c: Charging, result: ResultRequest): Promise<ChargeOutcome> {
  const recorded = await recordResult(c.admin, result);
  if (recorded.status !== "paid" && recorded.status !== "failed" && recorded.status !== "already") {
    logFailure(LABEL, { code: `record_${recorded.status}` });
    return outcome("not_recorded");
  }
  if (result.outcome === "succeeded") return { status: "paid", pence: result.amountPence };
  return { status: "failed", reason: result.reason, link: await emailBillLink(c.proof, c.admin, c.parentUserId) };
}

/** Anything else: ask Stripe what happened and record it; with no result, release. */
async function recheck(c: Charging, pi: Stripe.PaymentIntent): Promise<ChargeOutcome> {
  let latest: Stripe.PaymentIntent;
  try {
    latest = await getStripeClient().paymentIntents.retrieve(pi.id);
  } catch {
    logFailure(LABEL, { code: "recheck_failed" });
    return releaseAnd(c, "try_again");
  }
  const result = stripeResultOf(latest);
  if (result !== null) return settle(c, result);
  return latest.status === "processing" ? outcome("processing") : releaseAnd(c, "try_again");
}

async function confirmAndRecord(c: Charging, pi: Stripe.PaymentIntent, paymentMethodId: string): Promise<ChargeOutcome> {
  const confirmed = await confirmOffSession(pi, paymentMethodId, randomUUID());
  if (confirmed.kind === "other") return recheck(c, pi);
  if (confirmed.kind === "card_error") {
    const fromStripe = confirmed.intent === null ? null : stripeResultOf(confirmed.intent);
    const failed: ResultRequest = fromStripe?.outcome === "failed"
      ? fromStripe
      : { paymentIntentId: pi.id, outcome: "failed", amountPence: pi.amount, reason: confirmed.reason };
    return settle(c, failed);
  }
  const result = stripeResultOf(confirmed.intent);
  if (result !== null) return settle(c, result);
  return confirmed.intent.status === "processing" ? outcome("processing") : recheck(c, confirmed.intent);
}

async function charge(c: Charging, claim: ClaimedBill): Promise<ChargeOutcome> {
  if (claim.paymentMethodId === null || claim.customerId === null) {
    logFailure(LABEL, { code: "claim_without_card" });
    return releaseAnd(c, "try_again");
  }
  const ensured = await ensureBalanceIntent(c.admin, {
    parentUserId: c.parentUserId, billId: claim.billId, duePence: claim.duePence, customerId: claim.customerId, paymentIntentId: claim.paymentIntentId,
  });
  if (ensured.status !== "ready") return releaseAnd(c, ensured.status === "mismatch" ? "mismatch" : "try_again");
  const earlier = stripeResultOf(ensured.intent);
  if (earlier !== null) return settle(c, earlier);
  if (ensured.intent.status === "processing") return outcome("processing");
  return confirmAndRecord(c, ensured.intent, claim.paymentMethodId);
}

/** Charges the bill's due to the family's saved card, once. Never throws. */
export async function chargeBill(proof: AdminProof, admin: AdminClient, parentUserId: string): Promise<ChargeOutcome> {
  try {
    const claim = await claimBill(proof, admin, { parentUserId, kind: "charge" });
    if (claim.status !== "charging") return outcome(REFUSALS.includes(claim.status) ? (claim.status as ChargeRefusal) : "error");
    return await charge({ proof, admin, parentUserId }, claim);
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return outcome("error");
  }
}
