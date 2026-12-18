/**
 * The goodwill log's read (plan 08 row `read-goodwill.ts`; brief 08 §0.8, §5 "From 07"). BAI sees these lines as the
 * "Placement Guarantee" lines (F-10, OPEN §5d.2 as amended 2026-12-18); the stored kind stays `goodwill`.
 * Server-only, deliberately NOT `"use server"`. Read-only: 07's bill is the one store for these lines and 08 never
 * writes it.
 *
 * - An `AdminProof` first: without a real one it throws a TypeError before any read.
 * - `bill_lines` of kind `goodwill`, not removed, newest first, at most `LOG_ROWS` (one more is asked for, to say
 *   "Showing the newest 500"). Then each line's family through `parent_subscriptions`, its nanny's name and its
 *   author's name.
 * - Every row zod-parsed. Any failed read, a line that doesn't fit, or a bill that can't be found fails the whole log
 *   ("Could not read … — try again"), logged by code only. A missing name is "—".
 *
 * BB-wave2-231126/b08, 2026-12-18.
 */

import { z } from "zod";
import { isAdminProof, type AdminProof } from "@/lib/calls/admin-proof";
import { instant } from "@/lib/calls/zod-parts";
import { allPagesByIds, logFailure, type AdminClient } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";
import { familyLabel, fullName, nameOf, readNannyNames, readPeopleNames } from "./names";

export const LOG_ROWS = 500;

export interface GoodwillEntry {
  readonly id: string;
  readonly createdAt: string;
  /** The family's user id, for the link to her bill (`/admin/users/<id>/subscription`). */
  readonly parentUserId: string;
  readonly familyLabel: string;
  readonly nannyName: string;
  readonly amountPence: number;
  readonly reason: string;
  readonly addedBy: string;
}

export type GoodwillLog =
  | { readonly status: "ok"; readonly entries: readonly GoodwillEntry[]; readonly truncated: boolean }
  | { readonly status: "failed" };

const LABEL = "guarantees.goodwill";
const FAILED: GoodwillLog = Object.freeze({ status: "failed" });

const id = z.string().refine(isUuid);
const lineRows = z.array(z.object({
  id, parent_subscription_id: id, nanny_id: id.nullable(), amount_pence: z.number().int().min(1),
  note: z.string().trim().min(1), created_by: id.nullable(), created_at: instant,
}));
type Line = z.output<typeof lineRows>[number];
const billRows = z.array(z.object({ id, parent_user_id: id }));

class LogError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "LogError";
  }
}

const present = (values: readonly (string | null)[]): string[] => [...new Set(values.filter((v): v is string => v !== null))];

async function readLines(admin: AdminClient): Promise<readonly Line[]> {
  const { data, error } = await admin.from("bill_lines")
    .select("id, parent_subscription_id, nanny_id, amount_pence, note, created_by, created_at")
    .eq("kind", "goodwill").is("removed_at", null)
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .limit(LOG_ROWS + 1);
  if (error) throw new LogError(error.code ?? "lines_read_failed");
  const parsed = lineRows.safeParse(data);
  if (!parsed.success) throw new LogError("unexpected_line");
  return parsed.data;
}

/** Each bill's family, by bill id. */
async function readFamilies(admin: AdminClient, billIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const rows = await allPagesByIds(`${LABEL}.bills`, billIds, (chunk) => (from, to) =>
    admin.from("parent_subscriptions").select("id, parent_user_id").in("id", [...chunk]).order("id", { ascending: true }).range(from, to));
  if (!rows.ok) throw new LogError("bills_read_failed");
  const parsed = billRows.safeParse(rows.value);
  if (!parsed.success) throw new LogError("unexpected_bill");
  return new Map(parsed.data.map((b) => [b.id, b.parent_user_id]));
}

async function entriesOf(proof: AdminProof, admin: AdminClient, lines: readonly Line[]): Promise<readonly GoodwillEntry[]> {
  const families = await readFamilies(admin, present(lines.map((l) => l.parent_subscription_id)));
  const familyOf = (line: Line): string => {
    const family = families.get(line.parent_subscription_id);
    if (family === undefined) throw new LogError("bill_missing");
    return family;
  };
  const familyIds = lines.map(familyOf);
  const [nannies, people] = await Promise.all([
    readNannyNames(proof, admin, present(lines.map((l) => l.nanny_id))),
    readPeopleNames(proof, admin, present([...familyIds, ...lines.map((l) => l.created_by)])),
  ]);
  if (!nannies.ok || !people.ok) throw new LogError("names_read_failed");
  return Object.freeze(lines.map((line, i): GoodwillEntry => Object.freeze({
    id: line.id,
    createdAt: line.created_at,
    parentUserId: familyIds[i],
    familyLabel: familyLabel(people.value.get(familyIds[i])),
    nannyName: nameOf(nannies.value, line.nanny_id),
    amountPence: line.amount_pence,
    reason: line.note,
    addedBy: line.created_by === null ? fullName(undefined) : fullName(people.value.get(line.created_by)),
  })));
}

/** The live goodwill lines across every family, newest first, at most `LOG_ROWS`. */
export async function readGoodwillLog(proof: AdminProof, admin: AdminClient): Promise<GoodwillLog> {
  if (!isAdminProof(proof)) throw new TypeError("an admin proof is required (proveAdmin)");
  try {
    const lines = await readLines(admin);
    const shown = lines.slice(0, LOG_ROWS);
    const entries = shown.length === 0 ? Object.freeze([]) : await entriesOf(proof, admin, shown);
    return Object.freeze({ status: "ok", entries, truncated: lines.length > LOG_ROWS });
  } catch (thrown) {
    logFailure(LABEL, thrown instanceof LogError ? { code: thrown.code } : thrown);
    return FAILED;
  }
}
