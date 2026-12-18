/**
 * Stripe Dashboard links for the family's deposit and balance payments (plan 08 R10; brief 08 §0.4, §4 risk 3).
 * Built on the server, from the stored PaymentIntent id and the app's `STRIPE_MODE`:
 *
 * - test → `…/test/payments/<id>`; live → `…/payments/<id>` (never the hard-coded `/test/` of the dossier header);
 * - mode unset or not one of the two → no link (the panel says the links are off);
 * - an id that is not `pi_` + letters and digits → no link, so nothing else can be put into the URL.
 *
 * Refunds are made by hand in the Dashboard (brief 08 Q1); this only links to the payment. Walk 13 opens each link
 * in the sandbox (plan §9 item 5, §11 risk 1); if the form is wrong there, it changes here only.
 * BB-wave2-231126/b08, 2026-12-18.
 */

import { getStripeMode } from "@/lib/stripe/client";
import type { StripeMode } from "@/types/payments";

const DASHBOARD = "https://dashboard.stripe.com";
const PAYMENT_INTENT_ID = /^pi_[A-Za-z0-9]+$/;

/** The Dashboard page of one payment, or null (no mode, no id, or an id that doesn't fit). */
export function paymentHref(mode: StripeMode | null, paymentIntentId: string | null): string | null {
  if (mode === null || paymentIntentId === null || !PAYMENT_INTENT_ID.test(paymentIntentId)) return null;
  const prefix = mode === "test" ? `${DASHBOARD}/test` : DASHBOARD;
  return `${prefix}/payments/${paymentIntentId}`;
}

/** The app's Stripe mode, or null when it is unset or unknown (`getStripeMode` throws then). */
export function currentMode(): StripeMode | null {
  try {
    return getStripeMode();
  } catch {
    return null;
  }
}
