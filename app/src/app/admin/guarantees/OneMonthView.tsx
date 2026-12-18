import { notFound } from "next/navigation";
import { z } from "zod";
import { proveAdmin, type AdminProof } from "@/lib/calls/admin-proof";
import { instant } from "@/lib/calls/zod-parts";
import { allPagesByIds, logFailure, type AdminClient } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";
import { g2RefundState } from "@/lib/guarantees/money";
import { LOG_ROWS, readGoodwillLog } from "@/lib/guarantees/read-goodwill";
import { readFamilyMoney, type MoneyRead } from "@/lib/guarantees/read-money";
import { createAdminClient } from "@/lib/supabase/admin";
import { OneMonthClient } from "./OneMonthClient";
import type { LedgerRefund } from "./OneMonthLedger";
import type { GuaranteeListRow } from "./types";

/**
 * `/admin/guarantees` with `ONE_MONTH_GUARANTEE_ENABLED` on — the server half (plan 08 row `OneMonthView.tsx`; brief
 * 08 §0.2, §0.5, §0.8). Server component, read-only. BB-wave2-231126/b08, 2026-12-18.
 *
 * - `proveAdmin()` first; none → `notFound()` before any read.
 * - The ledger rows come from the page as today. For each money-back (G2) row, "Refunded" is its family's matched
 *   refunds since it was recorded (plan R5). `GuaranteeListRow` carries no family id and `types.ts` does not change
 *   (R14), so the G2 rows' owners, amounts and dates are read here by id (zod-parsed), then each family's money once.
 *   A row whose owner or money could not be read is "failed": shown as "Could not read payments", never a zero.
 * - 07's goodwill lines, shown as the Placement Guarantee lines, with their cap.
 */

const LABEL = "guarantees.ledger";
const id = z.string().refine(isUuid);
const ownerRows = z.array(z.object({ id, parent_user_id: id, paid_out_pence: z.number().int().min(0), recorded_at: instant }));
type Owner = z.output<typeof ownerRows>[number];

export async function OneMonthView({ rows }: { rows: readonly GuaranteeListRow[] }) {
  const proof = await proveAdmin();
  if (!proof) notFound();
  const admin = createAdminClient();
  const [refunds, goodwill] = await Promise.all([readLedgerRefunds(proof, admin, rows), readGoodwillLog(proof, admin)]);
  return <OneMonthClient rows={rows} refunds={refunds} goodwill={goodwill} goodwillLimit={LOG_ROWS} />;
}

/** The G2 rows' owners, amounts and dates by row id; null when the read failed or a row did not fit. */
async function readOwners(admin: AdminClient, rowIds: readonly string[]): Promise<ReadonlyMap<string, Owner> | null> {
  const read = await allPagesByIds(LABEL, rowIds, (chunk) => (from, to) =>
    admin
      .from("guarantee_events")
      .select("id, parent_user_id, paid_out_pence, recorded_at")
      .eq("promise", "G2")
      .in("id", [...chunk])
      .order("id", { ascending: true })
      .range(from, to));
  if (!read.ok) return null;
  const parsed = ownerRows.safeParse(read.value);
  if (!parsed.success) {
    logFailure(LABEL, { code: "unexpected_row" });
    return null;
  }
  return new Map(parsed.data.map((o) => [o.id, o]));
}

function refundOf(owner: Owner | undefined, money: ReadonlyMap<string, MoneyRead>): LedgerRefund {
  if (owner === undefined) return "failed";
  const read = money.get(owner.parent_user_id);
  if (read?.status !== "ok") return "failed";
  return g2RefundState(owner.paid_out_pence, owner.recorded_at, read.money.refunds);
}

async function readLedgerRefunds(proof: AdminProof, admin: AdminClient, rows: readonly GuaranteeListRow[]): Promise<Readonly<Record<string, LedgerRefund>>> {
  const rowIds = rows.filter((r) => r.promise === "G2").map((r) => r.id);
  if (rowIds.length === 0) return Object.freeze({});
  const allFailed = (): Readonly<Record<string, LedgerRefund>> => Object.freeze(Object.fromEntries(rowIds.map((r): [string, LedgerRefund] => [r, "failed"])));
  try {
    const owners = await readOwners(admin, rowIds);
    if (owners === null) return allFailed();
    const money = await readFamilyMoney(proof, admin, [...new Set([...owners.values()].map((o) => o.parent_user_id))]);
    return Object.freeze(Object.fromEntries(rowIds.map((r) => [r, refundOf(owners.get(r), money)])));
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return allFailed();
  }
}
