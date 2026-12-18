import { Card, CardContent } from "@/components/ui/card";
import type { RefundState } from "@/lib/guarantees/money";
import { choiceLabel, isOffered } from "./one-month";
import { LEDGER_COPY, PANEL_COPY, amountCell, recordedCell, refundStateLines } from "./one-month-copy";
import type { GuaranteeListRow } from "./types";

/**
 * The guarantee ledger with `ONE_MONTH_GUARANTEE_ENABLED` on (plan 08 row `OneMonthLedger.tsx`; brief 08 §0.2,
 * §0.4–§0.6; wording §5d). Today's table look (slate header) with the one-month columns. Old G1, G3 and G4 rows keep
 * their code and show "(retired)". A money-back row's "Refunded" comes from the family's stored refunds, read on the
 * server; a row whose money could not be read is red, never a zero figure (R11). BB-wave2-231126/b08, 2026-12-18.
 */

/** A money-back row's refunds, or "failed" when the family's money could not be read. */
export type LedgerRefund = RefundState | "failed";

const CELL = "px-4 py-2";

export function OneMonthLedger({ rows, refunds }: { rows: readonly GuaranteeListRow[]; refunds: Readonly<Record<string, LedgerRefund>> }) {
  if (rows.length === 0) {
    return (
      <Card>
        <CardContent className="p-5 text-sm text-slate-500">{LEDGER_COPY.empty}</CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        <table aria-label="Guarantees, newest first" className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              {LEDGER_COPY.columns.map((c) => (
                <th key={c} className={c === "Amount" ? `${CELL} text-right` : CELL}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <LedgerRow key={r.id} row={r} refund={refunds[r.id]} />
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

function LedgerRow({ row: r, refund }: { row: GuaranteeListRow; refund: LedgerRefund | undefined }) {
  return (
    <tr className="border-b border-slate-100 align-top last:border-0">
      <td className={CELL}>
        <p className="font-medium text-slate-900">{r.familyName || "(no name)"}</p>
        <p className="text-xs text-slate-500">{r.familyEmail ?? "no email"}</p>
      </td>
      <td className={`${CELL} font-semibold ${isOffered(r.promise) ? "text-violet-700" : "text-slate-500"}`}>{choiceLabel(r.promise)}</td>
      <td className={CELL}>{r.conditionMet ? LEDGER_COPY.met : LEDGER_COPY.notMet}</td>
      <td className={CELL}>
        {r.outcome}
        {r.notes && <p className="text-xs text-slate-500">{r.notes}</p>}
      </td>
      <td className={`${CELL} text-right tabular-nums`}>{amountCell(r.promise, r.paidOutPence)}</td>
      <td className={CELL}>{r.promise === "G2" ? <RefundedCell refund={refund} /> : LEDGER_COPY.none}</td>
      <td className={`${CELL} text-xs text-slate-500`}>{recordedCell(r.recordedBy, r.recordedAt)}</td>
    </tr>
  );
}

/** Not computed counts as not read: fail closed. */
function RefundedCell({ refund }: { refund: LedgerRefund | undefined }) {
  if (refund === undefined || refund === "failed") return <p className="text-red-700">{PANEL_COPY.readFailed}</p>;
  return (
    <>
      {refundStateLines(refund).map((line) => (
        <p key={line.text} className={line.tone === "amber" ? "text-amber-700" : undefined}>
          {line.text}
        </p>
      ))}
    </>
  );
}
