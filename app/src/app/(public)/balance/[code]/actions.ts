"use server";

/**
 * The family's one action on `/balance/<code>` (plan 07 row `[code]/actions.ts`; ledger B07 07c C7, + C16). Every
 * export of a `"use server"` file is a public endpoint, so this file exports exactly this action (and types). It takes
 * the CODE — never a bill id, a parent id or an intent id — and, in this order:
 *
 * 1. the switch (`balanceEnabled()`): off → `balance_disabled`, before the admin client is made or anything is read;
 * 2. `proveBalanceCode` on EVERY call (a proof is never cached): an unknown or malformed code → `invalid`; a proof read
 *    that failed → `try_again`;
 * 3. `payWithSaved` with that proof and bill, and a fresh press id (the confirm's idempotency key is per press).
 *
 * No login is read (03's D15 pattern). No answer carries an id; a throw is logged by this action's name only.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { randomUUID } from "node:crypto";
import { logFailure } from "@/lib/cohorts/db";
import { balanceEnabled } from "@/lib/features/flags";
import { payWithSaved, type SavedPayKind } from "@/lib/payments/balance/pay-saved";
import { proveBalanceCode } from "@/lib/payments/balance/proof";
import { createAdminClient } from "@/lib/supabase/admin";

// ── result shapes (types only: not runtime exports) ──

export type PayWithSavedCardError = "balance_disabled" | "invalid" | "declined" | "try_again";
export type PayWithSavedCardResult =
  | { readonly ok: true; readonly kind: "done" | "requires_action" }
  | { readonly ok: false; readonly error: PayWithSavedCardError };

const DISABLED: PayWithSavedCardResult = Object.freeze({ ok: false, error: "balance_disabled" });
const INVALID: PayWithSavedCardResult = Object.freeze({ ok: false, error: "invalid" });
const TRY_AGAIN: PayWithSavedCardResult = Object.freeze({ ok: false, error: "try_again" });

const RESULTS: Readonly<Record<SavedPayKind, PayWithSavedCardResult>> = Object.freeze({
  done: Object.freeze({ ok: true, kind: "done" }),
  requires_action: Object.freeze({ ok: true, kind: "requires_action" }),
  declined: Object.freeze({ ok: false, error: "declined" }),
  invalid: INVALID,
  try_again: TRY_AGAIN,
});

const resultOf = (kind: string): PayWithSavedCardResult =>
  Object.prototype.hasOwnProperty.call(RESULTS, kind) ? RESULTS[kind as SavedPayKind] : TRY_AGAIN;

/** "Pay £X with Visa ending 4242": the bill's intent confirmed on-session with the saved card, on the server. */
export async function payWithSavedCard(code: unknown): Promise<PayWithSavedCardResult> {
  if (!balanceEnabled()) return DISABLED;
  try {
    const admin = createAdminClient();
    const proven = await proveBalanceCode(admin, code);
    if (!proven.ok) return proven.status === "invalid" ? INVALID : TRY_AGAIN;
    const pressed = await payWithSaved(admin, proven.proof, proven.bill, randomUUID());
    return resultOf(pressed.kind);
  } catch (thrown) {
    logFailure("payWithSavedCard", thrown);
    return TRY_AGAIN;
  }
}
