import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import type { GoodwillEntry, GoodwillLog as GoodwillLogRead } from "@/lib/guarantees/read-goodwill";
import { formatDay, formatPence } from "./format";
import { GOODWILL_COPY, billLinkLabel, familyPageHref, truncatedNote } from "./one-month-copy";

/**
 * The "Placement Guarantee lines" log (plan 08 row `GoodwillLog.tsx`; brief 08 §0.8; wording §5d; visible name per
 * F-10, internal name kept). 07's live goodwill lines across every family, newest first, as read on the server
 * (`readGoodwillLog`). Read-only: each family links to its bill, where lines are added. BB-wave2-231126/b08, 2026-12-18.
 */

const CELL = "px-4 py-2";

export function GoodwillLog({ log, limit }: { log: GoodwillLogRead; limit: number }) {
  return (
    <Card>
      <CardContent className="space-y-3 p-0">
        <div className="px-5 pt-5">
          <h2 className="text-base font-semibold text-slate-900">{GOODWILL_COPY.heading}</h2>
          <p className="text-sm text-slate-500">{GOODWILL_COPY.intro}</p>
        </div>
        <LogBody log={log} limit={limit} />
      </CardContent>
    </Card>
  );
}

function LogBody({ log, limit }: { log: GoodwillLogRead; limit: number }) {
  if (log.status === "failed") return <p className="px-5 pb-5 text-sm text-red-700">{GOODWILL_COPY.failed}</p>;
  if (log.entries.length === 0) return <p className="px-5 pb-5 text-sm text-slate-500">{GOODWILL_COPY.empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table aria-label="Placement Guarantee lines, newest first" className="w-full text-left text-sm">
        <thead className="border-y border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            {GOODWILL_COPY.columns.map((c) => (
              <th key={c} className={c === "Amount" ? `${CELL} text-right` : CELL}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {log.entries.map((e) => (
            <LogRow key={e.id} entry={e} />
          ))}
        </tbody>
      </table>
      {log.truncated && <p className="px-5 py-3 text-xs text-slate-500">{truncatedNote(limit)}</p>}
    </div>
  );
}

function LogRow({ entry: e }: { entry: GoodwillEntry }) {
  return (
    <tr className="border-b border-slate-100 align-top last:border-0">
      <td className={`${CELL} whitespace-nowrap`}>{formatDay(e.createdAt)}</td>
      <td className={CELL}>
        <Link
          href={familyPageHref(e.parentUserId)}
          aria-label={billLinkLabel(e.familyLabel)}
          className="font-medium text-violet-700 underline underline-offset-2 hover:text-violet-900"
        >
          {e.familyLabel}
        </Link>
      </td>
      <td className={CELL}>{e.nannyName}</td>
      <td className={`${CELL} text-right tabular-nums`}>{formatPence(e.amountPence)}</td>
      <td className={CELL}>{e.reason}</td>
      <td className={`${CELL} text-slate-500`}>{e.addedBy}</td>
    </tr>
  );
}
