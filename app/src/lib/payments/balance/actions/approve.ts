"use server";

/**
 * Approve the bill and send the bill email (plan 07 row B1; brief §0.7–0.8; checks 8–9), through `runBalanceAction`
 * (R1). The flow is `../approve.ts`: 06's hours read on the server, `bill_approve` (both ticks, the due date and the
 * hours, else its refusal), then email B. `email` says whether email B went: `sent`, `no_email` (no usable address)
 * or `failed` (the approval stands either way).
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import type { MailResult } from "../mail";
import { approveAndSend } from "../approve";
import { balanceFail, NO_INPUT, runBalanceAction, type BalanceCommon, type BalanceFail } from "./common";

export type ApproveBalanceResult =
  | { readonly ok: true; readonly email: MailResult }
  | BalanceFail<BalanceCommon | "already" | "not_due" | "checkins_missing" | "hours_missing">;

export async function approveBalance(parentUserId: string): Promise<ApproveBalanceResult> {
  return runBalanceAction("approve", parentUserId, undefined, NO_INPUT, async ({ proof, admin, parentUserId: parent }) => {
    const approved = await approveAndSend(proof, admin, parent, new Date());
    return approved.status === "approved" ? { ok: true as const, email: approved.email } : balanceFail(approved.status);
  });
}
