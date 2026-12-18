"use server";

/**
 * `/admin/guarantees` with `ONE_MONTH_GUARANTEE_ENABLED` on — the family lookup (plan 08 row `one-month-actions.ts`,
 * R1, R13; brief 08 §3 Admin 1–2). BB-wave2-231126/b08, 2026-12-18.
 *
 * `findOneMonthFamily(email)`: the flag first (off → `one_month_guarantee_disabled`), then the admin proof (none →
 * `not_authorized`), then today's exact-email lookup (`findGuaranteeFamily`, reused as is: it checks the email before
 * any read), then the family panel, read for the id the server found. The browser never supplies an id for a read.
 * Read-only. Recording stays `recordGuarantee` (`actions.ts`).
 */
import { proveAdmin } from "@/lib/calls/admin-proof";
import { logFailure } from "@/lib/cohorts/db";
import { oneMonthGuaranteeEnabled } from "@/lib/features/flags";
import { readFamilyPanel, type FamilyPanel } from "@/lib/guarantees/read-panel";
import { createAdminClient } from "@/lib/supabase/admin";
import { findGuaranteeFamily, type FindFamilyResult, type GuaranteeFamily } from "./actions";

type LookupError = Extract<FindFamilyResult, { ok: false }>["error"];

export type FindOneMonthResult =
  | { ok: true; family: GuaranteeFamily; panel: FamilyPanel }
  | { ok: false; error: LookupError | "one_month_guarantee_disabled" };

export async function findOneMonthFamily(rawEmail: string): Promise<FindOneMonthResult> {
  if (!oneMonthGuaranteeEnabled()) return { ok: false, error: "one_month_guarantee_disabled" };
  const proof = await proveAdmin();
  if (!proof) return { ok: false, error: "not_authorized" };
  const found = await findGuaranteeFamily(rawEmail);
  if (!found.ok) return found;
  try {
    const panel = await readFamilyPanel(proof, createAdminClient(), found.family.parentUserId);
    return { ok: true, family: found.family, panel };
  } catch (thrown) {
    logFailure("guarantees.find", thrown);
    return { ok: false, error: "lookup_failed" };
  }
}
