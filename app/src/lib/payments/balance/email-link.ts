/**
 * The email-link flow (plan 07 row B5; brief §0.11, §3, Q6; R7): no saved card, or BAI's Resend after a failure (and
 * the Charge flow's one fallback email). One link per bill, worded by the bill's failure reason.
 *
 * 1. `bill_claim('link')` — no write; refuses a charge in flight, a paid or closed bill, nothing due, not approved.
 * 2. The family's customer: the claim's, or one made now with her address and stored on her row (`customerFor`).
 * 3. The bill's one PaymentIntent, unconfirmed (`ensureBalanceIntent`): the stored one or a new one. One that
 *    already succeeded is recorded as paid instead (`not_recorded` if the bill can't record it), and nothing is sent.
 * 4. The link: the stored code, or a new one; `<SITE_URL>/balance/<code>`.
 * 5. One email (C), worded "bank needs confirmation" / "declined" by the failure reason, else "no saved card".
 * 6. Only once it is out: `bill_link_sent` stores the code and counts the send. A send that fails counts nothing.
 *
 * Never throws: an unexpected failure is `error`, logged by code only. Server-only, deliberately NOT `"use server"`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import type Stripe from "stripe";
import type { AdminProof } from "@/lib/calls/admin-proof";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { customerFor } from "@/lib/payments/stripe-customer";
import { ensureBalanceIntent, stripeResultOf } from "./intent";
import { balanceLinkUrl, linkCodeFor, recordLinkSent } from "./link";
import { familyEmail, sendLinkEmail } from "./mail";
import { claimBill, recordResult, type ClaimedBill } from "./store";

const LABEL = "balance.email_link";

export type LinkRefusal = "in_flight" | "already" | "nothing_due" | "not_approved" | "invalid" | "error";

export type LinkOutcome =
  | { readonly status: "sent"; readonly count: number }
  /** The stored intent had already succeeded: recorded as paid, nothing sent. */
  | { readonly status: "paid" }
  /** The stored intent had already succeeded, but the bill couldn't record it: nothing sent; the panel's check retries. */
  | { readonly status: "not_recorded" }
  | { readonly status: "no_email" | "email_failed" | "code_changed" | "not_counted" | "mismatch" }
  | { readonly status: LinkRefusal };

const REFUSALS: readonly string[] = ["in_flight", "already", "nothing_due", "not_approved", "invalid", "error"];
const outcome = (status: Exclude<LinkOutcome["status"], "sent">): LinkOutcome => ({ status }) as LinkOutcome;

async function customerOf(admin: AdminClient, parentUserId: string, claim: ClaimedBill): Promise<string> {
  if (claim.customerId !== null) return claim.customerId;
  return customerFor(admin, parentUserId, { id: claim.billId, stripe_customer_id: null }, await familyEmail(admin, parentUserId));
}

/** Steps 4–6: the link, the one email, then the count. */
async function sendLink(proof: AdminProof, admin: AdminClient, parentUserId: string, claim: ClaimedBill): Promise<LinkOutcome> {
  const link = await linkCodeFor(admin, parentUserId);
  if (!link.ok) return outcome("error");
  const mailed = await sendLinkEmail(admin, parentUserId, {
    linkCase: link.failureReason ?? "no_card", duePence: claim.duePence, card: claim.card, url: balanceLinkUrl(link.code),
  });
  if (mailed !== "sent") return outcome(mailed === "no_email" ? "no_email" : "email_failed");
  const counted = await recordLinkSent(proof, admin, parentUserId, link.code);
  if (counted.status === "sent") return { status: "sent", count: counted.count };
  if (counted.status === "code_changed") return outcome("code_changed");
  logFailure(LABEL, { code: `count_${counted.status}` });
  return outcome("not_counted");
}

async function run(proof: AdminProof, admin: AdminClient, parentUserId: string): Promise<LinkOutcome> {
  const claim = await claimBill(proof, admin, { parentUserId, kind: "link" });
  if (claim.status !== "claimed") return outcome(REFUSALS.includes(claim.status) ? (claim.status as LinkRefusal) : "error");
  const customerId = await customerOf(admin, parentUserId, claim);
  const ensured = await ensureBalanceIntent(admin, {
    parentUserId, billId: claim.billId, duePence: claim.duePence, customerId, paymentIntentId: claim.paymentIntentId,
  });
  if (ensured.status !== "ready") return outcome(ensured.status);
  if (ensured.intent.status === "succeeded") return recordPaid(admin, ensured.intent);
  return sendLink(proof, admin, parentUserId, claim);
}

/** A stored intent that already succeeded: recorded as paid, nothing sent; a record that fails is `not_recorded`. */
async function recordPaid(admin: AdminClient, intent: Stripe.PaymentIntent): Promise<LinkOutcome> {
  const result = stripeResultOf(intent);
  const recorded = result === null ? null : await recordResult(admin, result);
  if (recorded?.status === "paid" || recorded?.status === "already") return outcome("paid");
  logFailure(LABEL, { code: `record_${recorded?.status ?? "no_result"}` });
  return outcome("not_recorded");
}

/** Emails the bill's payment link once. Never throws. */
export async function emailBillLink(proof: AdminProof, admin: AdminClient, parentUserId: string): Promise<LinkOutcome> {
  try {
    return await run(proof, admin, parentUserId);
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return outcome("error");
  }
}
