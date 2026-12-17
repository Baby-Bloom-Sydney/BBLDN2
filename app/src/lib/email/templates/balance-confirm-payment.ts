/**
 * balance_payment_link — the family's link to pay her balance (plan 07 §5d C, final wording; R7, R13). Sent by
 * `src/lib/payments/balance/mail.ts` → `sendEmail` (`email_type` `balance_payment_link`): once from the Charge
 * action's own failed result, and when BAI emails the link (no saved card) or presses Resend.
 *
 * - Subject, opening and button by case: the bank needs confirmation, declined, or no saved card.
 * - One button to the bill's page (`balanceLinkUrl(code)`, `<SITE_URL>/balance/<code>`); no other link but the
 *   client footer's legal links. The amount is the bill's due, through `formatPence`.
 * - Her first name and the URL are escaped with all five HTML characters; the subject carries no name.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { SITE_NAME } from "@/lib/constants";
import { emailFooter, emailHeader } from "@/lib/email/brand";
import { formatPence } from "@/app/admin/guarantees/format";
import { cardEnding, type CardFacts } from "@/lib/payments/balance/card-words";
import { escapeHtml, escapeText, oneLine } from "./call-email-parts";
import type { EmailTemplate } from "./types";

export type BalanceLinkCase = "authentication_required" | "card_declined" | "no_card";

export interface BalanceConfirmPaymentEmailParams {
  /** Her `user_profiles.first_name`; null or blank → "Hello,". */
  readonly firstName: string | null;
  readonly linkCase: BalanceLinkCase;
  /** `bill_due_pence`. */
  readonly duePence: number;
  /** The saved card that was declined; null → the card is left out. */
  readonly card: CardFacts | null;
  readonly url: string;
}

interface Words {
  readonly subject: string;
  readonly opening: readonly string[];
  readonly button: string;
}

const PARAGRAPH = "font-size:15px;color:#475569;line-height:1.6;margin:0 0 12px;";
const BUTTON =
  "background:#8B5CF6;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;";
const HEADING = "Your balance";
const TAIL = "You can pay by card or Apple Pay. The link is just for you, so please don't forward it.";

function wordsOf(p: BalanceConfirmPaymentEmailParams): Words {
  const due = formatPence(p.duePence);
  if (p.linkCase === "authentication_required") {
    return {
      subject: `Please confirm your ${SITE_NAME} payment of ${due}`,
      opening: [`We tried to take your balance of ${due}, but your bank wants you to confirm the payment first. This is a normal security check.`],
      button: `Confirm and pay ${due}`,
    };
  }
  if (p.linkCase === "card_declined") {
    const from = p.card === null ? "" : ` from your ${cardEnding(p.card)}`;
    return {
      subject: `Your ${SITE_NAME} payment of ${due} didn't go through`,
      opening: [`We tried to take your balance of ${due}${from}, but the payment didn't go through. You can try the same card again or use a different one.`],
      button: `Pay ${due}`,
    };
  }
  return { subject: `Pay your ${SITE_NAME} balance of ${due}`, opening: [`Your final bill is ready. Your balance is ${due}.`], button: `Pay ${due}` };
}

function greeting(firstName: string | null): string {
  const name = firstName?.trim() ?? "";
  return name === "" ? "Hello," : `Hi ${escapeHtml(name)},`;
}

export function balanceConfirmPaymentEmail(params: BalanceConfirmPaymentEmailParams): EmailTemplate {
  const words = wordsOf(params);
  const paragraph = (t: string) => `<p style="${PARAGRAPH}">${t}</p>`;
  const opening = [greeting(params.firstName), ...words.opening.map(escapeText)].map(paragraph).join("\n    ");
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e293b;background:#f8fafc;">
<div style="max-width:600px;margin:0 auto;padding:32px 16px;">
  <div style="background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;padding:32px;">
    ${emailHeader()}
    <h2 style="font-size:20px;font-weight:700;color:#1e293b;margin:0 0 16px;">${escapeText(HEADING)}</h2>
    ${opening}
    <p style="margin:24px 0;"><a href="${escapeHtml(params.url)}" style="${BUTTON}">${escapeText(words.button)}</a></p>
    ${paragraph(escapeText(TAIL))}
    ${emailFooter({ terms: "client", termsLabel: "Terms of Service" })}
  </div>
</div>
</body></html>`;
  return { subject: oneLine(words.subject), html };
}
