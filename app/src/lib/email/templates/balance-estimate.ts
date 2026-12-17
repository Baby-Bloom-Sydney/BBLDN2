/**
 * balance_estimate — the family's estimated bill, emailed once at the first placement (plan 07 §5d A, final wording;
 * R11, R13). Sent by `src/lib/payments/balance/first-week.ts` → `sendEmail` (`email_type` `balance_estimate`).
 *
 * - The amounts come from the bill's own terms, the deposit and the position's weekly hours, through `calc.ts`
 *   (the estimate's hours are capped); money is written with `formatPence`, never typed here.
 * - No hours on the position → the first-week line and the "about" figure are left out, and the estimate paragraph
 *   reads "Your first week comes off your bill once <nanny>'s first-week invoice is in."
 * - No deposit credit (none paid, or refunded) → no deposit line.
 * - The start date is the London calendar date's words ("Monday 8 February", `dayWords`), so the host zone can't move it.
 * - Names are escaped with all five HTML characters; the subject carries no name. The brand is `SITE_NAME`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { SITE_NAME } from "@/lib/constants";
import { dayWords } from "@/lib/calls/slot-words";
import { emailFooter, emailHeader } from "@/lib/email/brand";
import { formatPence } from "@/app/admin/guarantees/format";
import { computeBill, depositCreditPence, estimateHours, firstWeekPence, type DepositState } from "@/lib/payments/balance/calc";
import type { BillTerms } from "@/lib/payments/balance/terms";
import { escapeHtml, escapeText, oneLine } from "./call-email-parts";
import type { EmailTemplate } from "./types";

export interface BalanceEstimateEmailParams {
  /** The family's `user_profiles.first_name`; null or blank → "Hello,". */
  readonly firstName: string | null;
  readonly nannyFirstName: string;
  readonly nannyLastName: string | null;
  /** The placement's start date, a London calendar date ("YYYY-MM-DD"). */
  readonly startDate: string;
  /** The bill's own terms. */
  readonly terms: BillTerms;
  readonly deposit: DepositState;
  /** The position's weekly hours; null, 0 or not a quarter-hour step → no estimate. */
  readonly hoursPerWeek: number | null;
}

const MINUS = "−";
const PARAGRAPH = "font-size:15px;color:#475569;line-height:1.6;margin:0 0 12px;";
const LINE = "font-size:15px;color:#1e293b;line-height:1.6;margin:0 0 4px;";

const COPY = Object.freeze({
  subject: `Your estimated ${SITE_NAME} bill`,
  heading: "Your estimated bill",
} as const);

interface Names {
  readonly greeting: string;
  readonly nannyFull: string;
  readonly nannyFirst: string;
}

function namesOf(p: BalanceEstimateEmailParams): Names {
  const first = p.firstName?.trim() ?? "";
  const nannyFirst = escapeHtml(p.nannyFirstName.trim());
  const last = p.nannyLastName?.trim() ?? "";
  return {
    greeting: first === "" ? "Hello," : `Hi ${escapeHtml(first)},`,
    nannyFull: last === "" ? nannyFirst : `${nannyFirst} ${escapeHtml(last)}`,
    nannyFirst,
  };
}

/** The bill lines (already escaped) and whether an estimate was made. */
function linesOf(p: BalanceEstimateEmailParams): { readonly lines: readonly string[]; readonly estimated: boolean } {
  const credit = depositCreditPence(p.deposit);
  const hours = estimateHours(p.hoursPerWeek, p.terms);
  const lines = [`Placement fee: ${formatPence(p.terms.feePence)}`];
  if (credit > 0) lines.push(`Deposit paid: ${MINUS}${formatPence(credit)}`);
  if (hours === null) return { lines: lines.map(escapeText), estimated: false };
  const firstWeek = firstWeekPence(hours, p.terms);
  const bill = computeBill({ feePence: p.terms.feePence, firstWeekPence: firstWeek, goodwillPence: [], depositCreditPence: credit });
  lines.push(`First week (estimate): ${hours} hrs × ${formatPence(p.terms.flatHourlyPence)} = ${MINUS}${formatPence(firstWeek)}`);
  const escaped = lines.map(escapeText);
  return { lines: [...escaped, `<strong>${escapeText(`Balance (estimate): about ${formatPence(bill.chargePence)}`)}</strong>`], estimated: true };
}

function bodyOf(p: BalanceEstimateEmailParams): string {
  const names = namesOf(p);
  const { lines, estimated } = linesOf(p);
  const nannyInvoice = `${names.nannyFirst}'s first-week invoice`;
  const paragraphs = [
    names.greeting,
    `${names.nannyFull} starts with you on ${escapeText(dayWords(p.startDate).legend)}. Here is what we expect your bill to be:`,
  ].map((t) => `<p style="${PARAGRAPH}">${t}</p>`);
  const billLines = lines.map((t) => `<p style="${LINE}">${t}</p>`);
  const closing = [
    estimated
      ? `This is an estimate. Your final bill uses the hours on ${nannyInvoice}.`
      : `Your first week comes off your bill once ${nannyInvoice} is in.`,
    `After ${names.nannyFirst}'s first week, we'll check in with you both. We only take the balance once you're happy with ${names.nannyFirst}, and we'll send you the final amount first.`,
  ].map((t) => `<p style="${PARAGRAPH}">${t}</p>`);
  return [...paragraphs, `<div style="margin:0 0 16px;">${billLines.join("")}</div>`, ...closing].join("\n    ");
}

export function balanceEstimateEmail(params: BalanceEstimateEmailParams): EmailTemplate {
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e293b;background:#f8fafc;">
<div style="max-width:600px;margin:0 auto;padding:32px 16px;">
  <div style="background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;padding:32px;">
    ${emailHeader()}
    <h2 style="font-size:20px;font-weight:700;color:#1e293b;margin:0 0 16px;">${escapeText(COPY.heading)}</h2>
    ${bodyOf(params)}
    ${emailFooter({ terms: "client", termsLabel: "Terms of Service" })}
  </div>
</div>
</body></html>`;
  return { subject: oneLine(COPY.subject), html };
}
