/**
 * The webhook's step for a marked PaymentIntent (plan 07 R6, R7, R8). One call to `bill_record_result`; nothing here
 * writes a table or sends an email.
 *
 * - `succeeded` → the amount Stripe received; `paid` → `applied` (bill_paid_at, balance_pence, dfy.bill_paid).
 * - `requires_payment_method` (a failed attempt) → the intent's amount and a reason from `last_payment_error.code`:
 *   `authentication_required`, else `card_declined`; `failed` → `applied`. The Charge action sends the one fallback
 *   email; the webhook never does.
 * - A result already recorded (a replay, a later failure) → `ignored`.
 * - An unknown intent, a wrong amount, any other reply or any other status → throws, so the route answers 500 and
 *   marks the event `unresolved` with nothing written. The route's ledger answers Stripe's redelivery of that event
 *   as a duplicate (200) without running it again, so the row stays `unresolved` for a person. The message names the
 *   status only.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import type Stripe from "stripe";
import type { AdminClient } from "@/lib/cohorts/db";
import { recordResult, type FailureReason, type ResultRequest } from "./store";

/** The route's outcome for an event it handled (`handlers.ts` `HandlerOutcome`). */
export type BalanceOutcome = "applied" | "ignored";

function reasonOf(pi: Stripe.PaymentIntent): FailureReason {
  return pi.last_payment_error?.code === "authentication_required" ? "authentication_required" : "card_declined";
}

function requestOf(pi: Stripe.PaymentIntent): ResultRequest {
  if (pi.status === "succeeded") {
    return { paymentIntentId: pi.id, outcome: "succeeded", amountPence: pi.amount_received, reason: null };
  }
  if (pi.status === "requires_payment_method") {
    return { paymentIntentId: pi.id, outcome: "failed", amountPence: pi.amount, reason: reasonOf(pi) };
  }
  throw new Error(`balance intent: status ${String(pi.status)} is not a result`);
}

/** Records a marked PaymentIntent's result on its bill. */
export async function recordBalanceIntent(admin: AdminClient, pi: Stripe.PaymentIntent): Promise<BalanceOutcome> {
  const result = await recordResult(admin, requestOf(pi));
  switch (result.status) {
    case "paid":
    case "failed":
      return "applied";
    case "already":
      return "ignored";
    default:
      throw new Error(`balance intent: ${result.status}`);
  }
}
