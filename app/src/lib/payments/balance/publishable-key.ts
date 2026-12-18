/**
 * The Stripe publishable key for the family's payment page (plan 07 row `publishable-key.ts`, §3 C6, §12 "09"). The
 * one reader of the key for `/balance`; brief 09's production refusal reaches it through `getStripeMode()`.
 *
 * - Read on the server, at request time: the name is looked up indirectly, so Next.js never inlines it into a build.
 *   The page passes the key to its client as a prop.
 * - Missing, malformed (`pk_test_…` / `pk_live_…` only), or of a mode other than `getStripeMode()`'s → not available,
 *   and the page says "Payment is not available right now." A Stripe mode that is unset or unknown → not available.
 * - Logged by a code only, never the key.
 *
 * Server-only, deliberately NOT `"use server"`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { logFailure } from "@/lib/cohorts/db";
import { getStripeMode } from "@/lib/stripe/client";
import type { StripeMode } from "@/types/payments";

const LABEL = "balance.publishable_key";
const KEY_NAME = "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY";
const KEY_SHAPE: Readonly<Record<StripeMode, RegExp>> = Object.freeze({
  test: /^pk_test_[A-Za-z0-9]+$/,
  live: /^pk_live_[A-Za-z0-9]+$/,
});

export type PublishableKeyResult = { readonly ok: true; readonly key: string } | { readonly ok: false };

const UNAVAILABLE = Object.freeze({ ok: false } as const);

function modeOrNull(): StripeMode | null {
  try {
    return getStripeMode();
  } catch {
    return null;
  }
}

/** The publishable key when it matches the Stripe mode; else not available. */
export function readPublishableKey(): PublishableKeyResult {
  const mode = modeOrNull();
  if (mode === null) {
    logFailure(LABEL, { code: "stripe_mode_unset" });
    return UNAVAILABLE;
  }
  const key = process.env[KEY_NAME];
  if (typeof key !== "string" || !KEY_SHAPE[mode].test(key)) {
    logFailure(LABEL, { code: key === undefined || key === "" ? "missing" : "mode_mismatch" });
    return UNAVAILABLE;
  }
  return Object.freeze({ ok: true, key });
}
