/**
 * The saved-card button on the family's payment page (plan 07 row `[code]/actions.ts`; brief §4a (a); plan §2c: the
 * same intent, confirmed on-session, gives `requires_action` and Stripe.js runs her bank's check).
 *
 * - The bill's stored intent, checked against the bill (`payableIntent`). Paid → `done`; closed, not payable, or an
 *   intent that doesn't fit → `invalid`; a failed read → `try_again`. An intent Stripe already shows succeeded is
 *   recorded and answered `done`; processing → `done`; cancelled → `invalid`.
 * - The saved card must be on the intent's customer (else `invalid`). Then ONE on-session confirm on the server:
 *   `payment_method` the saved card, `use_stripe_sdk` (so `next_action` is Stripe.js's to run), key
 *   `balance-page-confirm-<pi>-<press id>` (one id per press, as 07b's Charge key).
 * - Stripe's answer: succeeded → recorded through `recordResult` (handoff 1) → `done`; processing → `done` (the done
 *   page says "We're confirming your payment"); `requires_action` → the client calls `handleNextAction` with the secret
 *   it already holds; a failed attempt or a card error → `declined`; anything else → `try_again`.
 * - No answer carries an id. Failures are logged by Stripe's error type or code only.
 *
 * Never throws. Server-only, deliberately NOT `"use server"`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import type Stripe from "stripe";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";
import { getStripeClient } from "@/lib/stripe/client";
import { reasonOf } from "./intent";
import { payableIntent, readSavedCard, recordFromStripe } from "./pay-page";
import type { BalanceFamilyProof, ProvenBill } from "./proof";

const LABEL = "balance.pay_saved";

export type SavedPayKind = "done" | "requires_action" | "declined" | "invalid" | "try_again";
export type SavedPayResult = { readonly kind: SavedPayKind };

const answer = (kind: SavedPayKind): SavedPayResult => Object.freeze({ kind });

/** A bill with no intent to confirm: paid → `done`; a failed read → `try_again`; otherwise `invalid`. */
const PAYABLE_ANSWER: Readonly<Record<"paid" | "invalid" | "error", SavedPayKind>> = Object.freeze({
  paid: "done",
  invalid: "invalid",
  error: "try_again",
});

function codeOf(thrown: unknown): { readonly code: string } {
  const { type, code } = (typeof thrown === "object" && thrown !== null ? thrown : {}) as { type?: unknown; code?: unknown };
  return { code: typeof code === "string" ? code : typeof type === "string" ? type : "unknown" };
}

const customerOf = (pi: Stripe.PaymentIntent): string | null => (typeof pi.customer === "string" ? pi.customer : pi.customer?.id ?? null);

/** Stripe's answer to the confirm, as the page's next step. */
async function afterConfirm(admin: AdminClient, pi: Stripe.PaymentIntent): Promise<SavedPayResult> {
  switch (pi.status) {
    case "succeeded":
      await recordFromStripe(admin, pi);
      return answer("done");
    case "processing":
      return answer("done");
    case "requires_action":
      return answer("requires_action");
    case "requires_payment_method":
      return answer("declined");
    default:
      logFailure(LABEL, { code: `status_${pi.status}` });
      return answer("try_again");
  }
}

async function confirmWithSaved(admin: AdminClient, bill: ProvenBill, pi: Stripe.PaymentIntent, pressId: string): Promise<SavedPayResult> {
  const saved = await readSavedCard(admin, bill.parentUserId);
  if (saved.status === "error") return answer("try_again");
  if (saved.status !== "found" || saved.card.customerId !== customerOf(pi)) return answer("invalid");
  try {
    const confirmed = await getStripeClient().paymentIntents.confirm(
      pi.id,
      { payment_method: saved.card.paymentMethodId, use_stripe_sdk: true },
      { idempotencyKey: `balance-page-confirm-${pi.id}-${pressId}` },
    );
    return await afterConfirm(admin, confirmed);
  } catch (thrown) {
    logFailure(LABEL, codeOf(thrown));
    return answer(reasonOf(thrown) === null ? "try_again" : "declined");
  }
}

/** Pays the bill's intent with the family's saved card, on-session. Never throws. */
export async function payWithSaved(admin: AdminClient, proof: BalanceFamilyProof, bill: ProvenBill, pressId: string): Promise<SavedPayResult> {
  if (!isUuid(pressId)) return answer("invalid");
  const payable = await payableIntent(proof, bill);
  if (payable.kind !== "intent") return answer(PAYABLE_ANSWER[payable.kind]);
  const pi = payable.intent;
  if (pi.status === "succeeded") {
    await recordFromStripe(admin, pi);
    return answer("done");
  }
  if (pi.status === "processing") return answer("done");
  if (pi.status === "canceled" || pi.status === "requires_capture") return answer("invalid");
  return confirmWithSaved(admin, bill, pi, pressId);
}
