"use server";

/**
 * Charge the saved card (plan 07 row B1, R4–R7; brief §0.9–0.10; checks 10–13, 21), through `runBalanceAction` (R1).
 * The flow is `../charge.ts`: the claim (one charge at a time; a second press is `in_flight`), the bill's one
 * PaymentIntent, its amount checked against the bill, the off-session confirm, and Stripe's reply recorded.
 *
 * - `paid`: recorded paid. `failed`: recorded failed, and the one fallback email was tried (`email`: the link
 *   flow's answer). `processing`: Stripe has not finished; the panel's Stripe check records it later.
 * - `try_again`: "Could not start the charge — try again" (nothing recorded, the claim released). `not_recorded`:
 *   Stripe answered but the result was not recorded. `mismatch`: the PaymentIntent's amount isn't the bill's.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { chargeBill, type ChargeRefusal } from "../charge";
import type { LinkOutcome } from "../email-link";
import type { FailureReason } from "../store";
import { balanceFail, NO_INPUT, runBalanceAction, type BalanceCommon, type BalanceFail } from "./common";

export type ChargeBalanceResult =
  | { readonly ok: true; readonly status: "paid"; readonly pence: number }
  | { readonly ok: true; readonly status: "failed"; readonly reason: FailureReason; readonly email: LinkOutcome["status"] }
  | { readonly ok: true; readonly status: "processing" }
  | BalanceFail<BalanceCommon | ChargeRefusal | "try_again" | "not_recorded" | "mismatch">;

export async function chargeBalance(parentUserId: string): Promise<ChargeBalanceResult> {
  return runBalanceAction("charge", parentUserId, undefined, NO_INPUT, async ({ proof, admin, parentUserId: parent }) => {
    const charged = await chargeBill(proof, admin, parent);
    switch (charged.status) {
      case "paid":
        return { ok: true as const, status: "paid" as const, pence: charged.pence };
      case "failed":
        return { ok: true as const, status: "failed" as const, reason: charged.reason, email: charged.link.status };
      case "processing":
        return { ok: true as const, status: "processing" as const };
      default:
        return balanceFail(charged.status);
    }
  });
}
