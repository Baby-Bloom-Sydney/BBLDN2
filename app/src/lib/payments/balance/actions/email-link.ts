"use server";

/**
 * Email the payment link (plan 07 row B1; brief §0.10–0.11, Q6; checks 13, 15): "Email payment link" with no saved
 * card, and "Resend link" after a failed charge. Through `runBalanceAction` (R1); the flow is `../email-link.ts`
 * (customer → the bill's one PaymentIntent → the link → one email → the count). An intent that had already succeeded
 * is recorded as paid and nothing is sent (`paid`). Every other answer is a refusal the panel shows.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { emailBillLink, type LinkOutcome } from "../email-link";
import { balanceFail, NO_INPUT, runBalanceAction, type BalanceCommon, type BalanceFail } from "./common";

type LinkRefusal = Exclude<LinkOutcome["status"], "sent" | "paid">;

export type EmailLinkResult =
  | { readonly ok: true; readonly status: "sent"; readonly count: number }
  | { readonly ok: true; readonly status: "paid" }
  | BalanceFail<BalanceCommon | LinkRefusal>;

export async function emailBalanceLink(parentUserId: string): Promise<EmailLinkResult> {
  return runBalanceAction("email-link", parentUserId, undefined, NO_INPUT, async ({ proof, admin, parentUserId: parent }) => {
    const sent = await emailBillLink(proof, admin, parent);
    if (sent.status === "sent") return { ok: true as const, status: "sent" as const, count: sent.count };
    if (sent.status === "paid") return { ok: true as const, status: "paid" as const };
    return balanceFail(sent.status);
  });
}
