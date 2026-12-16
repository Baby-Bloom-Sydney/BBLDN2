/**
 * The family's payment page and its done page: their one server read (plan 07 rows `[code]/page.tsx`,
 * `done/page.tsx`; R5, R10; 07b §10 items 4 and 6; the coordinator's H1 ruling). 03's `readDepositPage` pattern.
 *
 * - The bill comes only from the proof (the code is the key). Paid → `paid`; closed → `invalid` (both inert; a closed
 *   bill had nothing due, so it never had a link). Anything but `link` or `failed`, no stored intent, or nothing due →
 *   `invalid`. Only then is Stripe asked.
 * - `payableIntent`: the stored intent from Stripe, checked against the bill (the amount, `gbp`, this bill's marker);
 *   one that doesn't fit → `invalid`, logged.
 * - What Stripe shows (succeeded, or a failed attempt) is recorded through `recordResult` (handoff 1). A success the
 *   bill can't record is still "paid" for the family, since the money moved; it is logged `not_recorded` for BAI, and
 *   the dossier's check (07b `reconcile.ts`) asks Stripe again.
 * - `readPayPage`: an expiring calculation is refreshed first (R5, `tax-refresh.ts`; kept if that fails while it has
 *   hours left); then the client gets the intent's client secret, the amount, the saved card's brand and last four
 *   (only when that card is on the intent's customer, so its button can work) and the confirmed nanny's first name
 *   (wording D). Never the intent's id, the customer or the card's payment method.
 * - `readPayDone`: succeeded → `done`; processing → `processing`; any other open state → `back` to the page.
 *
 * Never throws. Failures are logged by code only. Server-only, deliberately NOT `"use server"`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import type Stripe from "stripe";
import { z } from "zod";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { UUID_RE } from "@/lib/deposit/code";
import { getStripeClient } from "@/lib/stripe/client";
import type { CardFacts } from "./card-words";
import { stripeResultOf } from "./intent";
import { BALANCE_MARKER } from "./marker";
import { isBalanceFamilyProof, type BalanceFamilyProof, type ProvenBill } from "./proof";
import { recordResult } from "./store";
import { needsTaxRefresh, refreshTax } from "./tax-refresh";

const LABEL = "balance.page";
const CURRENCY = "gbp";
const PAYABLE_STATES: ReadonlySet<string | null> = new Set(["link", "failed"]);

export type PayPageState =
  | {
      readonly kind: "pay";
      readonly clientSecret: string;
      readonly duePence: number;
      readonly card: CardFacts | null;
      readonly nannyFirstName: string | null;
    }
  | { readonly kind: "paid" | "processing" | "invalid" | "error" };

export type DoneState = { readonly kind: "done" | "processing" | "back" | "invalid" | "error" };

export type Payable =
  | { readonly kind: "intent"; readonly intent: Stripe.PaymentIntent }
  | { readonly kind: "paid" | "invalid" | "error" };

const PAID = Object.freeze({ kind: "paid" } as const);
const INVALID = Object.freeze({ kind: "invalid" } as const);
const ERROR = Object.freeze({ kind: "error" } as const);

function fits(pi: Stripe.PaymentIntent, bill: ProvenBill): boolean {
  return pi.amount === bill.duePence && pi.currency === CURRENCY && pi.metadata?.[BALANCE_MARKER] === bill.billId;
}

/** The bill's stored intent from Stripe, when the bill can still be paid on the page. Never throws. */
export async function payableIntent(proof: BalanceFamilyProof, bill: ProvenBill): Promise<Payable> {
  if (!isBalanceFamilyProof(proof) || proof.billId !== bill.billId || proof.parentUserId !== bill.parentUserId) return INVALID;
  if (bill.chargeState === "closed") return INVALID;
  if (bill.paid) return PAID;
  if (!PAYABLE_STATES.has(bill.chargeState) || bill.paymentIntentId === null || bill.duePence === null || bill.duePence <= 0) return INVALID;
  try {
    const pi = await getStripeClient().paymentIntents.retrieve(bill.paymentIntentId);
    if (fits(pi, bill)) return { kind: "intent", intent: pi };
    logFailure(LABEL, { code: "intent_mismatch" });
    return INVALID;
  } catch {
    logFailure(LABEL, { code: "retrieve_failed" });
    return ERROR;
  }
}

/** Records what Stripe shows; a result the bill can't take is logged, never thrown. */
export async function recordFromStripe(admin: AdminClient, pi: Stripe.PaymentIntent): Promise<void> {
  const result = stripeResultOf(pi);
  if (result === null) return;
  const recorded = await recordResult(admin, result);
  if (recorded.status !== "paid" && recorded.status !== "failed" && recorded.status !== "already") {
    logFailure(LABEL, { code: `not_recorded_${recorded.status}` });
  }
}

const cardRow = z.object({
  brand: z.string().min(1).max(40),
  last4: z.string().regex(/^[0-9]{4}$/),
  stripe_payment_method_id: z.string().min(1),
  stripe_customer_id: z.string().min(1),
});

export interface SavedCard extends CardFacts {
  /** Server only: never handed to a page. */
  readonly paymentMethodId: string;
  readonly customerId: string;
}

export type SavedCardRead = { readonly status: "found"; readonly card: SavedCard } | { readonly status: "none" | "error" };

/** The family's saved card (03's `family_saved_cards`). Never throws. */
export async function readSavedCard(admin: AdminClient, parentUserId: string): Promise<SavedCardRead> {
  try {
    const { data, error } = await admin.from("family_saved_cards")
      .select("brand, last4, stripe_payment_method_id, stripe_customer_id").eq("parent_user_id", parentUserId).maybeSingle();
    if (error) throw error;
    if (data === null) return { status: "none" };
    const row = cardRow.parse(data);
    return {
      status: "found",
      card: Object.freeze({ brand: row.brand, last4: row.last4, paymentMethodId: row.stripe_payment_method_id, customerId: row.stripe_customer_id }),
    };
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return { status: "error" };
  }
}

const idRow = (column: string) => z.object({ [column]: z.string().regex(UUID_RE) });

async function readOneId(admin: AdminClient, table: string, column: string, key: string, value: string): Promise<string | null> {
  const { data, error } = await admin.from(table).select(column).eq(key, value).maybeSingle();
  if (error) throw error;
  if (data === null) return null;
  return (idRow(column).parse(data) as Record<string, string>)[column];
}

/** The confirmed nanny's first name, or null (the line under the amount is then left out). Never throws. */
async function readNannyFirstName(admin: AdminClient, placementId: string | null): Promise<string | null> {
  if (placementId === null) return null;
  try {
    const nannyId = await readOneId(admin, "nanny_placements", "nanny_id", "id", placementId);
    const userId = nannyId === null ? null : await readOneId(admin, "nannies", "user_id", "id", nannyId);
    if (userId === null) return null;
    const { data, error } = await admin.from("user_profiles").select("first_name").eq("user_id", userId).maybeSingle();
    if (error) throw error;
    const first = z.object({ first_name: z.string().trim().min(1) }).safeParse(data);
    return first.success ? first.data.first_name : null;
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return null;
  }
}

function customerOf(pi: Stripe.PaymentIntent): string | null {
  return typeof pi.customer === "string" ? pi.customer : pi.customer?.id ?? null;
}

/** The stored calculation's expiry is readable and still ahead: Stripe will still record the VAT from it. */
function stillValid(expiresAt: string | null, now: Date): boolean {
  const at = expiresAt === null ? Number.NaN : Date.parse(expiresAt);
  return Number.isFinite(at) && at > now.getTime();
}

/**
 * R5: an expiring calculation made again on the same intent. A refresh that fails while the stored calculation has
 * hours left keeps the intent as it is (the refresh runs a day early); null only when it has expired or can't be read.
 */
async function withFreshTax(admin: AdminClient, bill: ProvenBill, pi: Stripe.PaymentIntent, now: Date): Promise<Stripe.PaymentIntent | null> {
  if (!needsTaxRefresh(bill.taxExpiresAt, now)) return pi;
  const refreshed = await refreshTax(admin, {
    parentUserId: bill.parentUserId, billId: bill.billId, duePence: pi.amount, intent: pi, oldCalculationId: bill.taxCalculationId,
  });
  if (refreshed.status === "refreshed") return refreshed.intent;
  return stillValid(bill.taxExpiresAt, now) ? pi : null;
}

async function payState(admin: AdminClient, bill: ProvenBill, found: Stripe.PaymentIntent, now: Date): Promise<PayPageState> {
  const pi = await withFreshTax(admin, bill, found, now);
  if (pi === null || typeof pi.client_secret !== "string" || pi.client_secret === "") return ERROR;
  const saved = await readSavedCard(admin, bill.parentUserId);
  if (saved.status === "error") return ERROR;
  const card = saved.status === "found" && saved.card.customerId === customerOf(pi) ? { brand: saved.card.brand, last4: saved.card.last4 } : null;
  const nannyFirstName = await readNannyFirstName(admin, bill.confirmedPlacementId);
  return { kind: "pay", clientSecret: pi.client_secret, duePence: pi.amount, card, nannyFirstName };
}

/** The payment page's state. Never throws. */
export async function readPayPage(admin: AdminClient, proof: BalanceFamilyProof, bill: ProvenBill, now: Date): Promise<PayPageState> {
  const payable = await payableIntent(proof, bill);
  if (payable.kind !== "intent") return { kind: payable.kind };
  const pi = payable.intent;
  await recordFromStripe(admin, pi);
  switch (pi.status) {
    case "succeeded":
      return PAID;
    case "processing":
      return { kind: "processing" };
    case "requires_payment_method":
    case "requires_confirmation":
    case "requires_action":
      return payState(admin, bill, pi, now);
    default:
      return INVALID;
  }
}

/** The done page's state: Stripe's word, recorded. Never throws. */
export async function readPayDone(admin: AdminClient, proof: BalanceFamilyProof, bill: ProvenBill): Promise<DoneState> {
  const payable = await payableIntent(proof, bill);
  if (payable.kind === "paid") return { kind: "done" };
  if (payable.kind !== "intent") return { kind: payable.kind };
  const pi = payable.intent;
  await recordFromStripe(admin, pi);
  if (pi.status === "succeeded") return { kind: "done" };
  if (pi.status === "processing") return { kind: "processing" };
  return pi.status === "canceled" ? { kind: "invalid" } : { kind: "back" };
}
