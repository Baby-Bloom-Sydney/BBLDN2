import Link from "next/link";
import type { FamilyMoney } from "@/lib/guarantees/money";
import type { FamilyPanel } from "@/lib/guarantees/read-panel";
import type { GuaranteeFamily } from "./actions";
import {
  PANEL_COPY,
  accessLine,
  balanceLine,
  confirmedLine,
  depositLine,
  depositRefundedLine,
  evidenceLine,
  familyPageHref,
  feePaidLine,
  monthClosedLine,
  monthLine,
  moneyBackRecordedLine,
  owedBackLine,
  refundStateLines,
  refundedSoFarLine,
} from "./one-month-copy";

/**
 * The family panel under Find, with `ONE_MONTH_GUARANTEE_ENABLED` on (plan 08 row `FamilyMoneyPanel.tsx`; brief 08
 * §0.3–§0.5, §0.7, §0.9–§0.10; wording §5d). Presentational: every figure was read and every link built on the
 * server (`readFamilyPanel`). Each part shows, or is left out on its own; a failed read is one red line, never a
 * zero figure (R11). Amber marks only what BAI still has to do. BB-wave2-231126/b08, 2026-12-18.
 */

const HINT = "text-xs text-slate-500";
const AMBER = "text-amber-700";
const STRIPE_LINK = "text-violet-700 underline underline-offset-2 hover:text-violet-900";

export function FamilyMoneyPanel({ family, panel }: { family: GuaranteeFamily; panel: FamilyPanel }) {
  const failed = !panel.money.ok || !panel.month.ok || !panel.confirmed.ok || !panel.access.ok || !panel.moneyBack.ok;
  return (
    <section aria-label="The family's payments and guarantee" className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/50 p-3 text-sm text-slate-700">
      <div>
        <p className="font-medium text-slate-900">{family.name || "(no name)"}</p>
        <p className="text-slate-500">{family.email}</p>
      </div>
      {failed && (
        <div>
          <p className="font-medium text-red-700">{PANEL_COPY.readFailed}</p>
          {!panel.money.ok && <p className={HINT}>{PANEL_COPY.readFailedHint}</p>}
        </div>
      )}
      {panel.money.ok && <MoneyLines money={panel.money.value} />}
      {panel.money.ok && <PaymentLinks money={panel.money.value} panel={panel} />}
      <PlacementLines panel={panel} />
      <MoneyBackLines panel={panel} />
    </section>
  );
}

function MoneyLines({ money }: { money: FamilyMoney }) {
  return (
    <div>
      <p>{depositLine(money.deposit)}</p>
      <p>{balanceLine(money.balance)}</p>
      <p>{refundedSoFarLine(money.refundedPence)}</p>
      <p>
        <strong className="text-slate-900">{feePaidLine(money.feeActuallyPaidPence)}</strong>
      </p>
      {money.owedBack && <p className={money.owedBack.refundedAt === null ? AMBER : undefined}>{owedBackLine(money.owedBack)}</p>}
      {money.depositRefund && <p>{depositRefundedLine(money.depositRefund)}</p>}
      {!money.isDfy && <p className={AMBER}>{PANEL_COPY.notDfy}</p>}
    </div>
  );
}

function PaymentLinks({ money, panel }: { money: FamilyMoney; panel: FamilyPanel }) {
  const byBank = money.deposit.status === "paid" && money.deposit.method === "bank_transfer";
  const hasPayment = money.paymentIds.deposit !== null || money.paymentIds.balance !== null;
  const { links } = panel;
  if (!byBank && !(links.mode === null && hasPayment) && !links.deposit && !links.balance) return null;
  return (
    <div className="space-y-0.5">
      {byBank && <p>{PANEL_COPY.bankDeposit}</p>}
      {byBank && (
        <p>
          <Link href={familyPageHref(panel.parentUserId)} className={STRIPE_LINK}>
            {PANEL_COPY.familyPageLink}
          </Link>
        </p>
      )}
      {links.mode === null && hasPayment && <p className={HINT}>{PANEL_COPY.linksOff}</p>}
      {links.deposit && <StripeLink href={links.deposit} text={PANEL_COPY.depositLink} />}
      {links.balance && <StripeLink href={links.balance} text={PANEL_COPY.balanceLink} />}
    </div>
  );
}

function StripeLink({ href, text }: { href: string; text: string }) {
  return (
    <p>
      <a href={href} target="_blank" rel="noopener noreferrer" className={STRIPE_LINK}>
        {text}
      </a>
    </p>
  );
}

function PlacementLines({ panel }: { panel: FamilyPanel }) {
  const { confirmed, month, access, evidence } = panel;
  return (
    <div>
      {confirmed.ok && <p>{confirmedLine(confirmed.value)}</p>}
      {confirmed.ok && confirmed.value && <p className={HINT}>{PANEL_COPY.confirmedHint}</p>}
      {month.ok && <p>{monthLine(month.value)}</p>}
      {month.ok && month.value.status === "open" && <p className={HINT}>{PANEL_COPY.monthHint}</p>}
      {month.ok && month.value.status === "closed" && <p className={AMBER}>{monthClosedLine(month.value.endsAt)}</p>}
      {access.ok && <p>{accessLine(access.value)}</p>}
      {access.ok && access.value && <p className={HINT}>{PANEL_COPY.accessHint}</p>}
      {evidence.ok && evidence.value && <p>{evidenceLine(evidence.value)}</p>}
      {!evidence.ok && <p>{PANEL_COPY.evidenceFailed}</p>}
    </div>
  );
}

function MoneyBackLines({ panel }: { panel: FamilyPanel }) {
  if (!panel.moneyBack.ok) return null;
  const record = panel.moneyBack.value;
  if (record === null) return <p>{PANEL_COPY.onceOnly}</p>;
  return (
    <div>
      <p>{moneyBackRecordedLine(record.recordedAt)}</p>
      {record.refund &&
        refundStateLines(record.refund).map((line) => (
          <p key={line.text} className={line.tone === "amber" ? AMBER : undefined}>
            {line.text}
          </p>
        ))}
    </div>
  );
}
