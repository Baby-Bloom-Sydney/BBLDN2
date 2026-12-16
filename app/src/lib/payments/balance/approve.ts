/**
 * The approve flow (plan 07 row B1; ledger + B22; brief §0.7–0.8). `actions/approve.ts` gates it and calls it.
 *
 * 1. `readBillPanel`: 06's hours for the first week, read on the server (never sent by the client).
 * 2. `bill_approve` with those hours (BAI's edit or entry wins in SQL): it checks both ticks, the due date and the
 *    hours, freezes the amounts and records the confirmed placement. A refusal is passed back; nothing is emailed.
 * 3. The frozen bill, read again (`readBillView`), becomes email B. The email goes only when its lines add up to the
 *    approved amounts (fee − first week − goodwill − deposit = due − owed back), so the family never gets a bill
 *    that disagrees with what will be charged. Anything else after the approval is `failed`: the approval stands.
 *
 * Server-only, deliberately NOT `"use server"`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import type { AdminProof } from "@/lib/calls/admin-proof";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import type { BalanceBillEmailParams } from "@/lib/email/templates/balance-bill";
import { computeBill, depositCreditPence } from "./calc";
import { sendBillEmail, type MailResult } from "./mail";
import { readBillPanel } from "./read";
import { approveBill } from "./store";
import { readBillView, type BillView } from "./view";

const LABEL = "balance.approve";

export type ApproveOutcome =
  | { readonly status: "approved"; readonly email: MailResult }
  | { readonly status: "already" | "not_due" | "checkins_missing" | "hours_missing" | "invalid" | "error" };

type BillParams = Omit<BalanceBillEmailParams, "firstName">;

/** Email B's figures from the frozen bill, or null when anything is missing or doesn't add up. */
function billParams(view: BillView): BillParams | null {
  const { panel } = view;
  const bill = panel.bill;
  if (bill === null || bill.approvedAt === null || bill.duePence === null || bill.owedBackPence === null) return null;
  const first = panel.lines.find((l) => l.kind === "first_week");
  if (first === undefined || first.hours === null || first.amountPence === null) return null;
  const goodwill = panel.lines.filter((l) => l.kind === "goodwill");
  if (goodwill.some((l) => l.amountPence === null || l.note === null)) return null;
  const nanny = view.confirmedNannyId === null ? undefined : view.nannies[view.confirmedNannyId];
  if (nanny === undefined) return null;
  const credit = depositCreditPence(panel.deposit);
  const lines = goodwill.map((l) => ({ note: l.note ?? "", pence: l.amountPence ?? 0 }));
  const sum = computeBill({ feePence: bill.terms.feePence, firstWeekPence: first.amountPence, goodwillPence: lines.map((l) => l.pence), depositCreditPence: credit });
  if (sum.chargePence !== bill.duePence || sum.owedBackPence !== bill.owedBackPence) return null;
  return {
    nannyFirstName: nanny.first, terms: bill.terms, depositCreditPence: credit, firstWeek: { hours: first.hours, pence: first.amountPence },
    goodwill: lines, duePence: bill.duePence, owedBackPence: bill.owedBackPence, card: panel.card,
  };
}

/** Step 3: email B from the frozen bill; never throws. */
async function sendApproved(proof: AdminProof, admin: AdminClient, parentUserId: string, now: Date): Promise<MailResult> {
  try {
    const read = await readBillView(proof, admin, parentUserId, now);
    const params = read.status === "ok" ? billParams(read.view) : null;
    if (params === null) {
      logFailure(LABEL, { code: read.status === "ok" ? "bill_email_mismatch" : "bill_view_failed" });
      return "failed";
    }
    return await sendBillEmail(admin, parentUserId, params);
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return "failed";
  }
}

/** Approve the family's bill and send email B; see the file header. */
export async function approveAndSend(proof: AdminProof, admin: AdminClient, parentUserId: string, now: Date): Promise<ApproveOutcome> {
  const read = await readBillPanel(proof, admin, parentUserId);
  if (!read.ok) return { status: read.status };
  if (read.value === null || read.value.bill === null) return { status: "invalid" };
  const invoice = read.value.firstWeek?.invoice;
  const found = invoice?.status === "found" ? invoice : null;
  const approved = await approveBill(proof, admin, { parentUserId, invoiceHours: found?.hours ?? null, invoiceNumbers: found?.numbers ?? null });
  if (approved.status !== "approved") return { status: approved.status };
  return { status: "approved", email: await sendApproved(proof, admin, parentUserId, now) };
}
