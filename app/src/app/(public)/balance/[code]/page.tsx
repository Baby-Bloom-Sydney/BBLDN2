import { notFound } from "next/navigation";
import { logFailure } from "@/lib/cohorts/db";
import { balanceEnabled } from "@/lib/features/flags";
import { amountLine, finalBillLine, payButton, savedCardButton } from "@/lib/payments/balance/page-copy";
import { readPayPage, type PayPageState } from "@/lib/payments/balance/pay-page";
import { proveBalanceCode } from "@/lib/payments/balance/proof";
import { readPublishableKey } from "@/lib/payments/balance/publishable-key";
import { createAdminClient } from "@/lib/supabase/admin";
import { BalanceAlreadyPaid, BalanceConfirming, BalanceUnavailable, InvalidBalanceLink } from "../InvalidBalanceLink";
import { BalancePayClient } from "./BalancePayClient";

/**
 * `/balance/<code>` — the family's payment page, with no login (plan 07 row `[code]/page.tsx`, §2c, §5d wording D; ledger
 * B07 07c C5, §2). Per request, in this order:
 *
 * 1. the switch (`balanceEnabled()`): off → 404 before the admin client, the proof or any read;
 * 2. the code, proven now (`proveBalanceCode`, never cached): malformed, unknown or replaced → the ONE invalid page; a
 *    failed proof read → "Payment is not available right now.";
 * 3. `readPayPage`: the stored intent from Stripe, checked against the bill, its result recorded (07b §10 item 6), an
 *    expiring tax calculation made again (R5). Paid → "This bill is already paid. Thank you."; processing → "We're
 *    confirming your payment."; closed, cancelled or not payable → invalid; a failure → not available;
 * 4. a bill to pay → the publishable key (missing or the wrong mode → not available), then the client with the code,
 *    the key, the secret and the lines worded here. No bill, customer, card or intent id goes to the browser.
 *
 * The family comes only from the code; no session or login is read. The layout sends no referrer and asks not to be
 * indexed. A throw is logged by the page's name only, never the code.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */
export const dynamic = "force-dynamic";

interface PageProps {
  readonly params: { readonly code: string };
}

type Notice = Exclude<PayPageState, { kind: "pay" }>["kind"];

const NOTICES: Readonly<Record<Notice, () => JSX.Element>> = Object.freeze({
  paid: BalanceAlreadyPaid,
  processing: BalanceConfirming,
  invalid: InvalidBalanceLink,
  error: BalanceUnavailable,
});

export default async function BalanceCodePage(props: PageProps) {
  if (!balanceEnabled()) notFound();
  try {
    return await balancePage(props.params.code);
  } catch (thrown) {
    logFailure("balance page", thrown);
    return <BalanceUnavailable />;
  }
}

/** Steps 2–4, after the switch. Any throw becomes "not available". */
async function balancePage(code: string) {
  const admin = createAdminClient();
  const proven = await proveBalanceCode(admin, code);
  if (!proven.ok) return proven.status === "invalid" ? <InvalidBalanceLink /> : <BalanceUnavailable />;
  const state = await readPayPage(admin, proven.proof, proven.bill, new Date());
  if (state.kind !== "pay") {
    const Shown = NOTICES[state.kind];
    return <Shown />;
  }
  const key = readPublishableKey();
  if (!key.ok) return <BalanceUnavailable />;
  const { clientSecret, duePence, card, nannyFirstName } = state;
  return (
    <BalancePayClient
      code={code}
      publishableKey={key.key}
      clientSecret={clientSecret}
      amount={amountLine(duePence)}
      payLabel={payButton(duePence)}
      savedCardLabel={card === null ? null : savedCardButton(duePence, card)}
      finalBill={nannyFirstName === null ? null : finalBillLine(nannyFirstName)}
    />
  );
}
