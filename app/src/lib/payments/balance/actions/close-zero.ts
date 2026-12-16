"use server";

/**
 * Close an approved bill with nothing to charge (plan 07 row B1; brief §0.12; check 16), through `runBalanceAction`
 * (R1). `bill_close` only: no Stripe call. An amount owed back is shown on the panel and refunded by hand (08), never
 * here. Refusals: `already`, `not_approved`, `not_zero`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { closeBill } from "../store";
import { balanceFail, NO_INPUT, runBalanceAction, type BalanceCommon, type BalanceFail } from "./common";

export type CloseZeroResult =
  | { readonly ok: true; readonly owedBackPence: number }
  | BalanceFail<BalanceCommon | "already" | "not_approved" | "not_zero">;

export async function closeBalanceAtZero(parentUserId: string): Promise<CloseZeroResult> {
  return runBalanceAction("close-zero", parentUserId, undefined, NO_INPUT, async ({ proof, admin, parentUserId: parent }) => {
    const closed = await closeBill(proof, admin, parent);
    return closed.status === "closed" ? { ok: true as const, owedBackPence: closed.owedBackPence } : balanceFail(closed.status);
  });
}
