import { Resend } from "resend";
import { createAdminClient } from "@/lib/supabase/admin";
import { fromAddress, SENDERS, SITE_NAME } from "@/lib/constants";

const resend = new Resend(process.env.RESEND_API_KEY);

/**
 * The From of every email in the tree. The display name is London's brand;
 * the address is re-hosted on `EMAIL_FROM_DOMAIN` because the provider only
 * accepts a verified sending domain (BAI 2026-10-01). Exported so
 * `constants.test.ts` can pin the host. Reverts to `SENDERS.noreply` at B-50.
 */
export const DEFAULT_FROM = `${SITE_NAME} <${fromAddress(SENDERS.noreply)}>`;

export interface SendEmailParams {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  from?: string;
  replyTo?: string;
  emailType: string;
  recipientUserId?: string;
  attachments?: Array<{ filename: string; content: Buffer }>;
}

export interface SendEmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

// F-6 (BB-wave2-231126/f6): the server log never carries a recipient's
// address. It names the email type and the user id; an error is logged by
// its code or name only, because its message or the object itself (a
// provider error, a database row) can quote the address. The full message
// still goes back to the caller and into the `email_logs` row.

/** Who an email was for, as the server log may say it. */
function recipientLabel(recipientUserId: string | undefined): string {
  return recipientUserId ? `user ${recipientUserId}` : "no user id";
}

/** An error as the server log may say it: its code, else its name. */
function errorTag(err: unknown): string {
  if (typeof err !== "object" || err === null) return "unknown";
  if ("code" in err && typeof err.code === "string" && err.code) return err.code;
  if ("name" in err && typeof err.name === "string" && err.name) return err.name;
  return "unknown";
}

export async function sendEmail(
  params: SendEmailParams,
): Promise<SendEmailResult> {
  const {
    to,
    subject,
    html,
    text,
    from,
    replyTo,
    emailType,
    recipientUserId,
    attachments,
  } = params;
  const recipientEmail = Array.isArray(to) ? to[0] : to;

  // Dev/test guard: when EMAIL_DEV_DRY_RUN is true, skip the real Resend
  // call but still log to email_logs so downstream "was the blast attempted"
  // assertions hold. MUST NEVER be set in production. Used by the T-040
  // autofire-on-signup E2E so the test can verify the pipeline without
  // spamming real nannies with localhost URLs.
  if (process.env.EMAIL_DEV_DRY_RUN === "true") {
    await logEmail({
      recipientUserId,
      recipientEmail,
      emailType,
      subject,
      bodyHtml: html,
      bodyText: text,
      status: "sent",
      providerMessageId: "dry-run",
    }).catch(() => {});
    console.log(
      `[Email] DRY-RUN — would send ${emailType} to ${recipientLabel(recipientUserId)}`,
    );
    return { success: true, messageId: "dry-run" };
  }

  try {
    const { data, error } = await resend.emails.send({
      from: from || DEFAULT_FROM,
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
      ...(text ? { text } : {}),
      ...(replyTo ? { replyTo } : {}),
      ...(attachments?.length ? { attachments } : {}),
    });

    if (error) {
      console.error(
        `[Email] Resend error (${errorTag(error)}) for ${emailType} to ${recipientLabel(recipientUserId)}`,
      );
      await logEmail({
        recipientUserId,
        recipientEmail,
        emailType,
        subject,
        bodyHtml: html,
        bodyText: text,
        status: "failed",
        errorMessage: error.message,
      });
      return { success: false, error: error.message };
    }

    const messageId = data?.id ?? undefined;

    await logEmail({
      recipientUserId,
      recipientEmail,
      emailType,
      subject,
      bodyHtml: html,
      bodyText: text,
      status: "sent",
      providerMessageId: messageId,
    });

    console.log(
      `[Email] Sent ${emailType} to ${recipientLabel(recipientUserId)} (${messageId})`,
    );
    return { success: true, messageId };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error(
      `[Email] Send exception (${errorTag(err)}) for ${emailType} to ${recipientLabel(recipientUserId)}`,
    );

    await logEmail({
      recipientUserId,
      recipientEmail,
      emailType,
      subject,
      bodyHtml: html,
      bodyText: text,
      status: "failed",
      errorMessage: message,
    }).catch(() => {}); // Don't let logging failure mask the real error

    return { success: false, error: message };
  }
}

// ── Batch send (for babysitting notifications etc.) ──

export interface BatchEmailItem {
  to: string;
  subject: string;
  html: string;
  text?: string;
  emailType: string;
  recipientUserId?: string;
}

export async function sendBatchEmails(emails: BatchEmailItem[]): Promise<{
  sent: number;
  failed: number;
}> {
  if (emails.length === 0) return { sent: 0, failed: 0 };

  // Dry-run guard — same intent as sendEmail. Logs every would-be send to
  // email_logs so the matchmaking blast pipeline's "did we attempt all
  // these nannies" assertions still hold without hitting Resend.
  if (process.env.EMAIL_DEV_DRY_RUN === "true") {
    console.log(`[Email] Batch DRY-RUN — would send ${emails.length} emails`);
    await Promise.allSettled(
      emails.map((email) =>
        logEmail({
          recipientUserId: email.recipientUserId,
          recipientEmail: email.to,
          emailType: email.emailType,
          subject: email.subject,
          bodyHtml: email.html,
          bodyText: email.text,
          status: "sent",
          providerMessageId: "dry-run",
        }),
      ),
    );
    return { sent: emails.length, failed: 0 };
  }

  // Use Resend Batch API — single request for up to 100 personalized emails
  const BATCH_LIMIT = 100;
  let sent = 0;
  let failed = 0;

  for (let i = 0; i < emails.length; i += BATCH_LIMIT) {
    const chunk = emails.slice(i, i + BATCH_LIMIT);

    try {
      const payload = chunk.map((email) => ({
        from: DEFAULT_FROM,
        to: [email.to],
        subject: email.subject,
        html: email.html,
        ...(email.text ? { text: email.text } : {}),
      }));

      const { data, error } = await resend.batch.send(payload);

      if (error) {
        console.error(
          `[Email] Batch API error (${errorTag(error)}) for ${chunk.length} emails`,
        );
        failed += chunk.length;

        // Log all as failed
        await Promise.allSettled(
          chunk.map((email) =>
            logEmail({
              recipientUserId: email.recipientUserId,
              recipientEmail: email.to,
              emailType: email.emailType,
              subject: email.subject,
              bodyHtml: email.html,
              bodyText: email.text,
              status: "failed",
              errorMessage: error.message,
            }),
          ),
        );
        continue;
      }

      // Batch succeeded — log each email
      const ids = data?.data ?? [];
      sent += ids.length;
      // If batch returned fewer IDs than sent, remaining are failures
      if (ids.length < chunk.length) {
        failed += chunk.length - ids.length;
      }

      await Promise.allSettled(
        chunk.map((email, idx) =>
          logEmail({
            recipientUserId: email.recipientUserId,
            recipientEmail: email.to,
            emailType: email.emailType,
            subject: email.subject,
            bodyHtml: email.html,
            bodyText: email.text,
            status: idx < ids.length ? "sent" : "failed",
            providerMessageId: ids[idx]?.id,
          }),
        ),
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unknown batch error";
      console.error(
        `[Email] Batch send exception (${errorTag(err)}) for ${chunk.length} emails`,
      );
      failed += chunk.length;

      await Promise.allSettled(
        chunk.map((email) =>
          logEmail({
            recipientUserId: email.recipientUserId,
            recipientEmail: email.to,
            emailType: email.emailType,
            subject: email.subject,
            bodyHtml: email.html,
            bodyText: email.text,
            status: "failed",
            errorMessage: message,
          }),
        ),
      );
    }
  }

  console.log(
    `[Email] Batch: ${sent} sent, ${failed} failed out of ${emails.length}`,
  );
  return { sent, failed };
}

// ── Email logging ──

interface LogEmailParams {
  recipientUserId?: string;
  recipientEmail: string;
  emailType: string;
  subject: string;
  bodyHtml?: string;
  bodyText?: string;
  status: "sent" | "failed";
  providerMessageId?: string;
  errorMessage?: string;
}

async function logEmail(params: LogEmailParams): Promise<void> {
  try {
    const admin = createAdminClient();
    // Supabase's .insert() resolves to `{ data, error }` rather than
    // throwing — without checking `error` here, schema mismatches (e.g.
    // a CHECK constraint on email_type rejecting a new value) silently
    // disappear and the email is sent but never reconciled in our logs.
    const { error } = await admin.from("email_logs").insert({
      recipient_user_id: params.recipientUserId ?? null,
      recipient_email: params.recipientEmail,
      email_type: params.emailType,
      subject: params.subject,
      body_html: params.bodyHtml ?? null,
      body_text: params.bodyText ?? null,
      status: params.status,
      sent_at: params.status === "sent" ? new Date().toISOString() : null,
      failed_at: params.status === "failed" ? new Date().toISOString() : null,
      error_message: params.errorMessage ?? null,
      provider_message_id: params.providerMessageId ?? null,
    });
    if (error) {
      console.error(
        `[Email] email_logs insert rejected (${errorTag(error)}) for type=${params.emailType} to ${recipientLabel(params.recipientUserId)}`,
      );
    }
  } catch (err) {
    console.error(
      `[Email] Failed to log email (${errorTag(err)}) for type=${params.emailType}`,
    );
  }
}
