/**
 * balance_bill — the family's final bill, emailed once when BAI approves it (plan 07 §5d B, final wording; R2, R13).
 * Sent by `src/lib/payments/balance/mail.ts` → `sendEmail` (`email_type` `balance_bill`).
 *
 * - Every amount is the bill's own, as approved: the fee from its terms, the deposit credit, the first-week line's
 *   amount (its hours shown capped, as the amount was made), each goodwill line, and the due or owed-back figure.
 *   Money is written with `formatPence`, never typed here.
 * - One closing line by case: a saved card ("We'll take … from your Visa ending 4242 soon."), no card (a secure link
 *   follows), nothing to pay, or owed back. An owed-back bill's balance reads as a minus figure.
 * - Names, notes and the card brand are escaped; the subject carries the amount and no name (an owed-back bill's
 *   subject names the amount back). The brand is `SITE_NAME`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { SITE_NAME } from "@/lib/constants";
import { emailFooter, emailHeader } from "@/lib/email/brand";
import { formatPence } from "@/app/admin/guarantees/format";
import { cardEnding, type CardFacts } from "@/lib/payments/balance/card-words";
import type { BillTerms } from "@/lib/payments/balance/terms";
import { escapeHtml, escapeText, oneLine } from "./call-email-parts";
import type { EmailTemplate } from "./types";

export interface BalanceBillEmailParams {
  /** The family's `user_profiles.first_name`; null or blank → "Hello,". */
  readonly firstName: string | null;
  /** The confirmed nanny's first name. */
  readonly nannyFirstName: string;
  /** The bill's own terms. */
  readonly terms: BillTerms;
  /** The deposit paid and not refunded; 0 → no deposit line. */
  readonly depositCreditPence: number;
  /** The first-week line as approved: its hours and its amount. */
  readonly firstWeek: { readonly hours: number; readonly pence: number };
  readonly goodwill: readonly { readonly note: string; readonly pence: number }[];
  readonly duePence: number;
  readonly owedBackPence: number;
  /** The saved card; null → the secure-link line. */
  readonly card: CardFacts | null;
}

const MINUS = "−";
/** What a family sees after each extra-cover line (BAI 2026-12-18, OPEN §5d.2). */
const GUARANTEE_NAME = "Nanny Placement Guarantee";
const PARAGRAPH = "font-size:15px;color:#475569;line-height:1.6;margin:0 0 12px;";
const LINE = "font-size:15px;color:#1e293b;line-height:1.6;margin:0 0 4px;";

const COPY = Object.freeze({
  heading: "Your final bill",
  lastLine: "If anything looks wrong, get in touch and we'll sort it out.",
} as const);

const minus = (pence: number): string => `${MINUS}${formatPence(pence)}`;

function greeting(firstName: string | null): string {
  const name = firstName?.trim() ?? "";
  return name === "" ? "Hello," : `Hi ${escapeHtml(name)},`;
}

/** The bill's lines, escaped; the balance line last, bold. */
function linesOf(p: BalanceBillEmailParams): readonly string[] {
  const hours = Math.min(p.firstWeek.hours, p.terms.maxHours);
  const lines = [`Placement fee: ${formatPence(p.terms.feePence)}`];
  if (p.depositCreditPence > 0) lines.push(`Deposit paid: ${minus(p.depositCreditPence)}`);
  lines.push(`First week: ${hours} hrs × ${formatPence(p.terms.flatHourlyPence)} = ${minus(p.firstWeek.pence)}`);
  p.goodwill.forEach((g) => lines.push(`${g.note.trim()} (${GUARANTEE_NAME}): ${minus(g.pence)}`));
  const balance = p.owedBackPence > 0 ? minus(p.owedBackPence) : formatPence(p.duePence);
  return [...lines.map(escapeText), `<strong>${escapeText(`Balance: ${balance}`)}</strong>`];
}

/** The one closing line, by case. */
function closingOf(p: BalanceBillEmailParams): string {
  if (p.owedBackPence > 0) {
    const back = formatPence(p.owedBackPence);
    return `You've paid ${back} more than your bill, so we'll refund ${back} to you.`;
  }
  if (p.duePence === 0) return "There's nothing more to pay. Thank you.";
  const due = formatPence(p.duePence);
  if (p.card === null) return `We'll email you a secure link to pay ${due}.`;
  return `We'll take ${due} from your ${cardEnding(p.card)} soon. You don't need to do anything.`;
}

function bodyOf(p: BalanceBillEmailParams): string {
  const nanny = escapeHtml(p.nannyFirstName.trim());
  const opening = [greeting(p.firstName), `Thanks for talking with us after ${nanny}'s first week. Here is your final bill:`]
    .map((t) => `<p style="${PARAGRAPH}">${t}</p>`);
  const billLines = linesOf(p).map((t) => `<p style="${LINE}">${t}</p>`);
  const closing = [escapeText(closingOf(p)), escapeText(COPY.lastLine)].map((t) => `<p style="${PARAGRAPH}">${t}</p>`);
  return [...opening, `<div style="margin:0 0 16px;">${billLines.join("")}</div>`, ...closing].join("\n    ");
}

export function balanceBillEmail(params: BalanceBillEmailParams): EmailTemplate {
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
  return { subject: oneLine(subjectOf(params)), html };
}

/** The amount in the subject: what is due, or for an owed-back bill what comes back. */
function subjectOf(p: BalanceBillEmailParams): string {
  if (p.owedBackPence > 0) return `Your ${SITE_NAME} bill: ${formatPence(p.owedBackPence)} back to you`;
  return `Your ${SITE_NAME} bill: ${formatPence(p.duePence)}`;
}
