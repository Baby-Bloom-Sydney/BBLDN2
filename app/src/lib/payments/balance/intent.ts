/**
 * The bill's one PaymentIntent (plan 07 R4, R5, R6; brief §4a option (a); 07a handoff 2).
 *
 * `ensureBalanceIntent`:
 * - A stored intent (the claim's `payment_intent_id`) is retrieved, never remade.
 * - Otherwise: the tax is calculated on the same pence as the charge, tax-inclusive, from the customer's address, or
 *   with country GB only when she has none (R5). The calculation's total must equal the amount, else `mismatch`.
 *   Then one unconfirmed card intent: the family's customer, the marker (`bb_balance_bill` = the bill id) and her user
 *   id, the tax hook, key `balance-intent-<bill>`. It is stored (`bill_store_intent`) before any money moves; another
 *   intent already stored wins and is retrieved instead.
 * - Every intent handed back has the bill's amount, `gbp` and the bill's marker, or the answer is `mismatch`, so a
 *   confirm can never take an amount `bill_record_result` would refuse.
 * - The calculation's key (`balance-tax-<bill>`) keeps a retried create on the same calculation, so the intent's key
 *   is never reused with other parameters.
 *
 * `confirmOffSession` confirms the stored intent with the saved card, off-session, key `balance-confirm-<pi>-<press>`:
 *   one key per Charge press, so the SDK's retries within a press reuse it and a press after a release asks Stripe
 *   again instead of getting a saved answer back. A second payment is stopped by the one intent and the claim.
 * `reasonOf` maps an error on `error.code` (R6): `authentication_required` → that; any other card error →
 * `card_declined`; anything else → null ("Could not start the charge — try again").
 *
 * Every Stripe call goes through `getStripeClient()` (plan §12, 09). Failures are logged by Stripe's error type or
 * code only, never a message. Server-only, deliberately NOT `"use server"`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import type Stripe from "stripe";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";
import { getStripeClient } from "@/lib/stripe/client";
import { BALANCE_MARKER } from "./marker";
import { storeIntent, type FailureReason, type ResultRequest } from "./store";

const LABEL = "balance.intent";
const CURRENCY = "gbp";
const TAX_REFERENCE = "dfy_balance";
const NO_ADDRESS_COUNTRY = "GB";
const MS_PER_SECOND = 1000;
const CARD_ERROR = "StripeCardError";
const AUTHENTICATION_REQUIRED = "authentication_required";

export interface IntentRequest {
  readonly parentUserId: string;
  /** The bill's id (`parent_subscriptions.id`), the marker's value. */
  readonly billId: string;
  /** `bill_due_pence`, frozen at approval. */
  readonly duePence: number;
  readonly customerId: string;
  /** The stored intent, from the claim; null when none is stored yet. */
  readonly paymentIntentId: string | null;
}

export type IntentResult =
  | { readonly status: "ready"; readonly intent: Stripe.PaymentIntent }
  | { readonly status: "mismatch" }
  | { readonly status: "error" };

const MISMATCH = Object.freeze({ status: "mismatch" } as const);
const ERROR = Object.freeze({ status: "error" } as const);

/** A Stripe error's type or code for the log; never its message. */
function stripeCode(thrown: unknown): { readonly code: string } {
  if (typeof thrown !== "object" || thrown === null) return { code: "unknown" };
  const { type, code } = thrown as { readonly type?: unknown; readonly code?: unknown };
  if (typeof code === "string") return { code };
  return { code: typeof type === "string" ? type : "unknown" };
}

/** The bill's amount, in pounds sterling, carrying this bill's marker. */
function fits(pi: Stripe.PaymentIntent, req: IntentRequest): boolean {
  return pi.amount === req.duePence && pi.currency === CURRENCY && pi.metadata?.[BALANCE_MARKER] === req.billId;
}

function verdict(pi: Stripe.PaymentIntent, req: IntentRequest): IntentResult {
  if (fits(pi, req)) return { status: "ready", intent: pi };
  logFailure(LABEL, { code: "intent_mismatch" });
  return MISMATCH;
}

async function checked(stripe: Stripe, id: string, req: IntentRequest): Promise<IntentResult> {
  return verdict(await stripe.paymentIntents.retrieve(id), req);
}

export type TaxTarget = Pick<Stripe.Tax.CalculationCreateParams, "customer" | "customer_details">;

/** The customer's address when she has one; else GB only (R5). Null: the customer is deleted. Also the page's refresh. */
export async function taxTargetOf(stripe: Stripe, customerId: string): Promise<TaxTarget | null> {
  const customer = await stripe.customers.retrieve(customerId);
  if ("deleted" in customer && customer.deleted === true) return null;
  const country = (customer as Stripe.Customer).address?.country ?? null;
  if (country !== null && country !== "") return { customer: customerId };
  return { customer_details: { address: { country: NO_ADDRESS_COUNTRY }, address_source: "billing" } };
}

/** The tax on the bill's pence, tax-inclusive. Keyed `balance-tax-<bill>`; the page's refresh passes its own key. */
export async function calculateTax(
  stripe: Stripe, req: Pick<IntentRequest, "billId" | "duePence">, target: TaxTarget, key = `balance-tax-${req.billId}`,
): Promise<Stripe.Tax.Calculation> {
  return stripe.tax.calculations.create(
    { currency: CURRENCY, ...target, line_items: [{ amount: req.duePence, reference: TAX_REFERENCE, tax_behavior: "inclusive" }] },
    { idempotencyKey: key },
  );
}

async function createIntent(stripe: Stripe, req: IntentRequest, calculationId: string): Promise<Stripe.PaymentIntent> {
  return stripe.paymentIntents.create(
    {
      amount: req.duePence, currency: CURRENCY, customer: req.customerId, payment_method_types: ["card"],
      metadata: { [BALANCE_MARKER]: req.billId, user_id: req.parentUserId },
      hooks: { inputs: { tax: { calculation: calculationId } } },
    },
    { idempotencyKey: `balance-intent-${req.billId}` },
  );
}

/** Calculate, create and store; another intent already stored wins. */
async function newIntent(admin: AdminClient, stripe: Stripe, req: IntentRequest): Promise<IntentResult> {
  const target = await taxTargetOf(stripe, req.customerId);
  if (target === null) {
    logFailure(LABEL, { code: "customer_deleted" });
    return ERROR;
  }
  const calc = await calculateTax(stripe, req, target);
  if (calc.amount_total !== req.duePence) {
    logFailure(LABEL, { code: "tax_total_mismatch" });
    return MISMATCH;
  }
  if (calc.id === null) {
    logFailure(LABEL, { code: "tax_calculation_without_id" });
    return ERROR;
  }
  const calculationId = calc.id;
  const pi = await createIntent(stripe, req, calculationId);
  const expires = calc.expires_at === null ? null : new Date(calc.expires_at * MS_PER_SECOND);
  const stored = await storeIntent(admin, {
    parentUserId: req.parentUserId, paymentIntentId: pi.id, taxCalculationId: expires === null ? null : calculationId, taxExpiresAt: expires,
  });
  if (stored.status === "stored") return verdict(pi, req);
  if (stored.status === "conflict") {
    logFailure(LABEL, { code: "intent_conflict" });
    return checked(stripe, stored.paymentIntentId, req);
  }
  return ERROR;
}

const fitsRequest = (req: IntentRequest): boolean =>
  isUuid(req.parentUserId) && isUuid(req.billId) && Number.isInteger(req.duePence) && req.duePence > 0 && req.customerId.length > 0;

/** The bill's one PaymentIntent: the stored one, or a new one (R4, R5). Never throws. */
export async function ensureBalanceIntent(admin: AdminClient, req: IntentRequest): Promise<IntentResult> {
  if (!fitsRequest(req)) return ERROR;
  try {
    const stripe = getStripeClient();
    if (req.paymentIntentId !== null) return await checked(stripe, req.paymentIntentId, req);
    return await newIntent(admin, stripe, req);
  } catch (thrown) {
    logFailure(LABEL, stripeCode(thrown));
    return ERROR;
  }
}

/** R6: `authentication_required` → that; any other card error → `card_declined`; anything else → null. */
export function reasonOf(error: unknown): FailureReason | null {
  if (typeof error !== "object" || error === null) return null;
  const { type, code } = error as { readonly type?: unknown; readonly code?: unknown };
  if (code === AUTHENTICATION_REQUIRED) return AUTHENTICATION_REQUIRED;
  return type === CARD_ERROR ? "card_declined" : null;
}

export type ConfirmResult =
  | { readonly kind: "result"; readonly intent: Stripe.PaymentIntent }
  | { readonly kind: "card_error"; readonly reason: FailureReason; readonly intent: Stripe.PaymentIntent | null }
  | { readonly kind: "other" };

function intentOf(error: unknown): Stripe.PaymentIntent | null {
  const pi: unknown = (error as { readonly payment_intent?: unknown }).payment_intent;
  return typeof pi === "object" && pi !== null && typeof (pi as { readonly id?: unknown }).id === "string" ? (pi as Stripe.PaymentIntent) : null;
}

/** Confirms the stored intent off-session with the saved card, keyed by the intent and the press. Never throws. */
export async function confirmOffSession(pi: Stripe.PaymentIntent, paymentMethodId: string, pressId: string): Promise<ConfirmResult> {
  try {
    const confirmed = await getStripeClient().paymentIntents.confirm(
      pi.id,
      { payment_method: paymentMethodId, off_session: true },
      { idempotencyKey: `balance-confirm-${pi.id}-${pressId}` },
    );
    return { kind: "result", intent: confirmed };
  } catch (thrown) {
    const reason = reasonOf(thrown);
    logFailure(LABEL, stripeCode(thrown));
    if (reason === null) return { kind: "other" };
    return { kind: "card_error", reason, intent: intentOf(thrown) };
  }
}

/**
 * What Stripe says about the intent, as a result `recordResult` takes (handoff 1): succeeded → the amount received;
 * a failed attempt (`requires_payment_method` with a `last_payment_error`) → failed, with its reason; anything else
 * (never attempted, processing, waiting) → null.
 */
export function stripeResultOf(pi: Stripe.PaymentIntent): ResultRequest | null {
  if (pi.status === "succeeded") {
    return { paymentIntentId: pi.id, outcome: "succeeded", amountPence: pi.amount_received, reason: null };
  }
  if (pi.status !== "requires_payment_method" || pi.last_payment_error === null || pi.last_payment_error === undefined) return null;
  const reason: FailureReason = pi.last_payment_error.code === AUTHENTICATION_REQUIRED ? AUTHENTICATION_REQUIRED : "card_declined";
  return { paymentIntentId: pi.id, outcome: "failed", amountPence: pi.amount, reason };
}
