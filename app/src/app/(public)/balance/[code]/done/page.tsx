import { notFound, redirect } from "next/navigation";
import { logFailure } from "@/lib/cohorts/db";
import { balanceEnabled } from "@/lib/features/flags";
import { readPayDone, type DoneState } from "@/lib/payments/balance/pay-page";
import { proveBalanceCode } from "@/lib/payments/balance/proof";
import { createAdminClient } from "@/lib/supabase/admin";
import { BalanceConfirming, BalanceDone, BalanceUnavailable, InvalidBalanceLink } from "../../InvalidBalanceLink";

/**
 * `/balance/<code>/done` — where the payment page goes after paying, and where a redirecting method comes back (plan
 * 07 row `done/page.tsx`; handoff 1; 07b §10 item 6; ledger B07 07c C8). The switch first (off → 404 before any read),
 * then the code proven, then `readPayDone`: the bill's stored intent from Stripe, and what Stripe says recorded through
 * `recordResult` (so the bill is Paid at once, before the webhook):
 * - succeeded → "Payment received. Thank you."; processing → "We're confirming your payment.";
 * - not paid yet → back to `/balance/<code>` (the redirect runs outside the try, as Next.js throws to redirect);
 * - cancelled or not this bill's → the invalid page; a failure → "Payment is not available right now."
 *
 * Stripe's own query values on the way back (`payment_intent`, `payment_intent_client_secret`) are never read: the bill
 * comes from the code only. No login is read.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */
export const dynamic = "force-dynamic";

interface PageProps {
  readonly params: { readonly code: string };
  readonly searchParams?: Readonly<Record<string, string | string[] | undefined>>;
}

type Shown = DoneState["kind"];

const NOTICES: Readonly<Record<Exclude<Shown, "back">, () => JSX.Element>> = Object.freeze({
  done: BalanceDone,
  processing: BalanceConfirming,
  invalid: InvalidBalanceLink,
  error: BalanceUnavailable,
});

/** The code, then Stripe's word. Any throw → `error`, logged by the page's name only. */
async function doneState(code: string): Promise<Shown> {
  try {
    const admin = createAdminClient();
    const proven = await proveBalanceCode(admin, code);
    if (!proven.ok) return proven.status === "invalid" ? "invalid" : "error";
    return (await readPayDone(admin, proven.proof, proven.bill)).kind;
  } catch (thrown) {
    logFailure("balance done page", thrown);
    return "error";
  }
}

export default async function BalanceDonePage({ params }: PageProps) {
  if (!balanceEnabled()) notFound();
  const shown = await doneState(params.code);
  if (shown === "back") redirect(`/balance/${params.code}`);
  const Notice = NOTICES[shown];
  return <Notice />;
}
