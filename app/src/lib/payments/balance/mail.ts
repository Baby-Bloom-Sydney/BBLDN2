/**
 * The bill's two emails to the family (plan 07 R7, R13): B at approval (`balance_bill`), C for the payment link
 * (`balance_payment_link`: once from a failed charge, the no-card link and BAI's Resend).
 *
 * - Her first name and address are read from `user_profiles` (the deposit email's source); one plain address only,
 *   never a list or a "Name <…>" form. None usable → `no_email`, nothing sent.
 * - A failed read, or a send that fails or throws → `failed`. `sendEmail` writes its own `email_logs` row (and with
 *   `EMAIL_DEV_DRY_RUN=true` sends nothing). Logged by code only: never an address, a name or a message.
 *
 * Server-only, deliberately NOT `"use server"`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { z } from "zod";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { EMAIL_MAX } from "@/lib/deposit/constants";
import { sendEmail } from "@/lib/email/resend";
import { balanceBillEmail, type BalanceBillEmailParams } from "@/lib/email/templates/balance-bill";
import { balanceConfirmPaymentEmail, type BalanceConfirmPaymentEmailParams } from "@/lib/email/templates/balance-confirm-payment";
import type { EmailTemplate } from "@/lib/email/templates/types";

export type MailResult = "sent" | "no_email" | "failed";

export const BILL_EMAIL_TYPE = "balance_bill";
export const LINK_EMAIL_TYPE = "balance_payment_link";

const LABEL = "balance.mail";
const address = z.email().max(EMAIL_MAX);
const contactRow = z.object({ email: z.string().nullable(), first_name: z.string().nullable() });

interface Contact {
  readonly email: string;
  readonly firstName: string | null;
}

/** Her address and first name; null with none usable; "failed" when the read fails. */
async function readContact(admin: AdminClient, parentUserId: string): Promise<Contact | null | "failed"> {
  const { data, error } = await admin.from("user_profiles").select("email, first_name").eq("user_id", parentUserId).maybeSingle();
  if (error) {
    logFailure(LABEL, error);
    return "failed";
  }
  const row = contactRow.safeParse(data);
  if (data === null || !row.success) return null;
  const email = row.data.email?.trim() ?? "";
  return address.safeParse(email).success ? { email, firstName: row.data.first_name } : null;
}

async function send(admin: AdminClient, parentUserId: string, emailType: string, build: (firstName: string | null) => EmailTemplate): Promise<MailResult> {
  const contact = await readContact(admin, parentUserId);
  if (contact === "failed") return "failed";
  if (contact === null) {
    logFailure(LABEL, { code: "no_email" });
    return "no_email";
  }
  try {
    const { subject, html } = build(contact.firstName);
    const sent = await sendEmail({ to: contact.email, subject, html, emailType, recipientUserId: parentUserId });
    if (sent.success) return "sent";
    logFailure(LABEL, { code: "send_failed" });
    return "failed";
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return "failed";
  }
}

/** Email B, the final bill. */
export async function sendBillEmail(admin: AdminClient, parentUserId: string, params: Omit<BalanceBillEmailParams, "firstName">): Promise<MailResult> {
  return send(admin, parentUserId, BILL_EMAIL_TYPE, (firstName) => balanceBillEmail({ ...params, firstName }));
}

/** Email C, the payment link. */
export async function sendLinkEmail(admin: AdminClient, parentUserId: string, params: Omit<BalanceConfirmPaymentEmailParams, "firstName">): Promise<MailResult> {
  return send(admin, parentUserId, LINK_EMAIL_TYPE, (firstName) => balanceConfirmPaymentEmail({ ...params, firstName }));
}

/** Her one usable address, for a new Stripe customer (`customerFor`); null with none, or when the read fails. */
export async function familyEmail(admin: AdminClient, parentUserId: string): Promise<string | null> {
  const contact = await readContact(admin, parentUserId);
  return contact === null || contact === "failed" ? null : contact.email;
}
