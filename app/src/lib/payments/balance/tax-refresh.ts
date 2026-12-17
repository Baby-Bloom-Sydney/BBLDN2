/**
 * The tax calculation's refresh on the family's payment page (plan 07 R5; §9 "7-day page"; §11 risk 1).
 *
 * Stripe Tax keeps a calculation for 90 days, and the intent's `hooks.inputs.tax.calculation` records the VAT from it
 * when the payment succeeds. A link can be opened long after it was sent, so before the page shows:
 * - `needsTaxRefresh`: the stored calculation has expired, or expires within a day (so it can't run out while she
 *   pays); a stored time that doesn't read counts as expired. No calculation stored → nothing to refresh.
 * - `refreshTax`: a new calculation on the same pence, from the customer the intent carries (her address, or GB only;
 *   `taxTargetOf`, as the intent was made); its total must equal the bill's, else `mismatch` and nothing changes. Then
 *   the intent's `hooks` point at it, and `bill_store_intent` is called with the SAME intent id, which keeps the intent
 *   and stores the new calculation and its expiry (amendment 22). Keys: `balance-tax-<bill>-after-<old calculation>`
 *   and `balance-tax-hook-<pi>-<new calculation>`, so two page loads at once make one calculation.
 *
 * Never throws; failures are logged by Stripe's error type or code only. Server-only, deliberately NOT `"use server"`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import type Stripe from "stripe";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";
import { getStripeClient } from "@/lib/stripe/client";
import { calculateTax, taxTargetOf } from "./intent";
import { storeIntent } from "./store";

const LABEL = "balance.tax_refresh";
const MS_PER_SECOND = 1000;
const HOURS = 24;
const MS_PER_HOUR = 3_600_000;

/** A calculation within this of its expiry is made again. */
export const TAX_REFRESH_MARGIN_MS = HOURS * MS_PER_HOUR;

export function needsTaxRefresh(expiresAt: string | null, now: Date): boolean {
  if (expiresAt === null) return false;
  const at = Date.parse(expiresAt);
  return !Number.isFinite(at) || at - now.getTime() <= TAX_REFRESH_MARGIN_MS;
}

export interface RefreshRequest {
  readonly parentUserId: string;
  readonly billId: string;
  readonly duePence: number;
  /** The bill's stored intent, as Stripe returned it. */
  readonly intent: Stripe.PaymentIntent;
  readonly oldCalculationId: string | null;
}

export type RefreshResult =
  | { readonly status: "refreshed"; readonly intent: Stripe.PaymentIntent }
  | { readonly status: "mismatch" }
  | { readonly status: "error" };

const ERROR = Object.freeze({ status: "error" } as const);
const MISMATCH = Object.freeze({ status: "mismatch" } as const);

function customerIdOf(pi: Stripe.PaymentIntent): string | null {
  const { customer } = pi;
  if (typeof customer === "string") return customer;
  return customer === null || customer === undefined ? null : customer.id;
}

function codeOf(thrown: unknown): { readonly code: string } {
  const { type, code } = (typeof thrown === "object" && thrown !== null ? thrown : {}) as { type?: unknown; code?: unknown };
  return { code: typeof code === "string" ? code : typeof type === "string" ? type : "unknown" };
}

async function refresh(admin: AdminClient, stripe: Stripe, req: RefreshRequest, customerId: string): Promise<RefreshResult> {
  const target = await taxTargetOf(stripe, customerId);
  if (target === null) return ERROR;
  const calc = await calculateTax(stripe, req, target, `balance-tax-${req.billId}-after-${req.oldCalculationId ?? "none"}`);
  if (calc.amount_total !== req.duePence) {
    logFailure(LABEL, { code: "tax_total_mismatch" });
    return MISMATCH;
  }
  if (calc.id === null || calc.expires_at === null) return ERROR;
  const calculationId = calc.id;
  const updated = await stripe.paymentIntents.update(
    req.intent.id,
    { hooks: { inputs: { tax: { calculation: calculationId } } } },
    { idempotencyKey: `balance-tax-hook-${req.intent.id}-${calculationId}` },
  );
  const stored = await storeIntent(admin, {
    parentUserId: req.parentUserId, paymentIntentId: req.intent.id, taxCalculationId: calculationId,
    taxExpiresAt: new Date(calc.expires_at * MS_PER_SECOND),
  });
  if (stored.status !== "stored" || stored.paymentIntentId !== req.intent.id) {
    logFailure(LABEL, { code: `store_${stored.status}` });
    return ERROR;
  }
  return { status: "refreshed", intent: updated };
}

/** A new calculation for the bill's stored intent, on its hooks and stored (R5). Never throws. */
export async function refreshTax(admin: AdminClient, req: RefreshRequest): Promise<RefreshResult> {
  const customerId = customerIdOf(req.intent);
  if (!isUuid(req.parentUserId) || !isUuid(req.billId) || !Number.isInteger(req.duePence) || req.duePence <= 0 || customerId === null) {
    logFailure(LABEL, { code: "request_invalid" });
    return ERROR;
  }
  try {
    return await refresh(admin, getStripeClient(), req, customerId);
  } catch (thrown) {
    logFailure(LABEL, codeOf(thrown));
    return ERROR;
  }
}
