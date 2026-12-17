/**
 * The bill's payment link (plan 07 row `link.ts`, §0.10–0.11; R10). One code per bill: 256 random bits in 03's form
 * (`depositCodeFrom`, 43 characters), kept once stored, so a Resend sends the same link. The URL is
 * `<SITE_URL>/balance/<code>` (07c's page).
 *
 * The order is the deposit link's (03): the code is read (or made), the email goes out, and only then does
 * `bill_link_sent` store the code and count the send. A stored code other than the one just emailed (two first sends
 * at once) is answered as `code_changed`, so the caller can say the email's link is not the bill's.
 *
 * Server-only, deliberately NOT `"use server"` (`src/lib/invite/mint.ts:1-9`). The code is read here for the email
 * only; it never reaches the panel.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { AdminProof } from "@/lib/calls/admin-proof";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { SITE_URL } from "@/lib/constants";
import { DEPOSIT_CODE_BYTES } from "@/lib/deposit/constants";
import { depositCodeFrom, isDepositCode, isUuid } from "@/lib/deposit/code";
import { linkSent, type FailureReason, type LinkSentResult } from "./store";

const LABEL = "balance.link";
const codeRow = z.object({
  bill_link_code: z.string().refine(isDepositCode).nullable(),
  bill_failure_reason: z.enum(["authentication_required", "card_declined"]).nullable(),
});

/** A new 256-bit link code. */
export function newBalanceCode(): string {
  return depositCodeFrom(randomBytes(DEPOSIT_CODE_BYTES));
}

/** `<SITE_URL>/balance/<code>`; anything that is not a code throws. */
export function balanceLinkUrl(code: string): string {
  if (!isDepositCode(code)) throw new RangeError("not a balance link code");
  return `${SITE_URL}/balance/${code}`;
}

export type LinkCodeResult =
  | { readonly ok: true; readonly code: string; readonly failureReason: FailureReason | null }
  | { readonly ok: false };

/**
 * The bill's stored code (or a new one when none is stored) and its failure reason, so a Resend after a failed charge
 * keeps that wording. A failed read or a row that doesn't fit → not ok.
 */
export async function linkCodeFor(admin: AdminClient, parentUserId: string): Promise<LinkCodeResult> {
  if (!isUuid(parentUserId)) return { ok: false };
  const { data, error } = await admin.from("parent_subscriptions").select("bill_link_code, bill_failure_reason").eq("parent_user_id", parentUserId).maybeSingle();
  if (error) {
    logFailure(LABEL, error);
    return { ok: false };
  }
  const row = codeRow.safeParse(data);
  if (data === null || !row.success) {
    logFailure(LABEL, { code: data === null ? "missing_row" : "unexpected_row" });
    return { ok: false };
  }
  return { ok: true, code: row.data.bill_link_code ?? newBalanceCode(), failureReason: row.data.bill_failure_reason };
}

export type RecordLinkResult = LinkSentResult | { readonly status: "code_changed"; readonly count: number };

/** After the email is out: `bill_link_sent` stores the code (kept once set) and counts the send. */
export async function recordLinkSent(proof: AdminProof, admin: AdminClient, parentUserId: string, code: string): Promise<RecordLinkResult> {
  const sent = await linkSent(proof, admin, { parentUserId, code });
  if (sent.status !== "sent" || sent.code === code) return sent;
  logFailure(LABEL, { code: "code_changed" });
  return { status: "code_changed", count: sent.count };
}
