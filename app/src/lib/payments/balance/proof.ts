/**
 * The balance link's family proof (plan 07 row `proof.ts`, R10; 07b §10 item 4, "the code is the key"). The page,
 * its done page and its one action take one, so nothing on `/balance` acts on a bill without the code that bill holds.
 *
 * - Made only by `proveBalanceCode()`: the code's format is checked first (a bad one makes no database call), then
 *   one read of `parent_subscriptions` by `bill_link_code` only. No row → `invalid` (an unknown code, or an emailed
 *   code another send replaced before it was stored). A row → a proof for that family, and the bill's own facts.
 * - Branded at the type level (the brand symbol isn't exported) and at run time (`isBalanceFamilyProof` accepts only
 *   an object issued in this process), 03's `DepositParentProof` shape.
 * - Nothing here reads a login: the link is the family's key, as 03's deposit link is (D15).
 * - Server-only, deliberately NOT `"use server"`. Failures are logged by error code only, never the code.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { z } from "zod";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { isDepositCode, UUID_RE } from "@/lib/deposit/code";

declare const BALANCE_FAMILY_PROOF: unique symbol;

export type BalanceFamilyProof = {
  readonly kind: "balance_family_proof";
  readonly parentUserId: string;
  readonly billId: string;
  readonly [BALANCE_FAMILY_PROOF]: true;
};

export type BillChargeState = "charging" | "failed" | "link" | "paid" | "closed";

/** The bill as the page needs it. Never shown as it is: the page reads its words from it. */
export interface ProvenBill {
  readonly billId: string;
  readonly parentUserId: string;
  readonly chargeState: BillChargeState | null;
  readonly paid: boolean;
  readonly duePence: number | null;
  readonly paymentIntentId: string | null;
  readonly taxCalculationId: string | null;
  readonly taxExpiresAt: string | null;
  readonly confirmedPlacementId: string | null;
}

export type ProveBalanceResult =
  | { readonly ok: true; readonly proof: BalanceFamilyProof; readonly bill: ProvenBill }
  | { readonly ok: false; readonly status: "invalid" | "error" };

const LABEL = "balance.proof";
const COLUMNS = "id, parent_user_id, bill_charge_state, bill_paid_at, bill_due_pence, bill_stripe_payment_intent_id, "
  + "bill_tax_calculation_id, bill_tax_calculation_expires_at, bill_confirmed_placement_id";

const uuid = z.string().regex(UUID_RE);
const billRow = z.object({
  id: uuid,
  parent_user_id: uuid,
  bill_charge_state: z.enum(["charging", "failed", "link", "paid", "closed"]).nullable(),
  bill_paid_at: z.string().nullable(),
  bill_due_pence: z.number().int().min(0).nullable(),
  bill_stripe_payment_intent_id: z.string().min(1).nullable(),
  bill_tax_calculation_id: z.string().min(1).nullable(),
  bill_tax_calculation_expires_at: z.string().nullable(),
  bill_confirmed_placement_id: uuid.nullable(),
});

const issued = new WeakSet<object>();
const INVALID = Object.freeze({ ok: false, status: "invalid" } as const);
const ERROR = Object.freeze({ ok: false, status: "error" } as const);

function issue(row: z.output<typeof billRow>): ProveBalanceResult {
  const proof = Object.freeze({ kind: "balance_family_proof", parentUserId: row.parent_user_id, billId: row.id }) as BalanceFamilyProof;
  issued.add(proof);
  const bill: ProvenBill = Object.freeze({
    billId: row.id,
    parentUserId: row.parent_user_id,
    chargeState: row.bill_charge_state,
    paid: row.bill_paid_at !== null || row.bill_charge_state === "paid",
    duePence: row.bill_due_pence,
    paymentIntentId: row.bill_stripe_payment_intent_id,
    taxCalculationId: row.bill_tax_calculation_id,
    taxExpiresAt: row.bill_tax_calculation_expires_at,
    confirmedPlacementId: row.bill_confirmed_placement_id,
  });
  return Object.freeze({ ok: true, proof, bill });
}

/** The family a balance code belongs to, proven, with its bill; or `invalid` (every bad case) or `error`. */
export async function proveBalanceCode(admin: AdminClient, code: unknown): Promise<ProveBalanceResult> {
  if (!isDepositCode(code)) return INVALID;
  try {
    const { data, error } = await admin.from("parent_subscriptions").select(COLUMNS).eq("bill_link_code", code).maybeSingle();
    if (error) {
      logFailure(LABEL, error);
      return ERROR;
    }
    if (data === null) return INVALID;
    const row = billRow.safeParse(data);
    if (!row.success) {
      logFailure(LABEL, { code: "unexpected_row" });
      return ERROR;
    }
    return issue(row.data);
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return ERROR;
  }
}

export function isBalanceFamilyProof(value: unknown): value is BalanceFamilyProof {
  return typeof value === "object" && value !== null && issued.has(value);
}
