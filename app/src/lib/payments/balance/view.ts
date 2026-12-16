/**
 * The dossier's one read for the Bill panel (plan 07 row B9, ledger + B14; brief §3; 07a handoffs 1, 3–5).
 *
 * 1. The Stripe check (`reconcileBill`, handoff 1) runs first, so the panel shows what Stripe says.
 * 2. `readBillPanel` (07a): the bill, its lines, the check-ins, the saved card's brand and last four, 06's hours.
 * 3. What the panel shows beside it, which `readBillPanel` doesn't read:
 *    - the nannies' names, by nanny id: the first-week placement's nanny ("waiting for Sophie's first-week invoice";
 *      07a's first-week line carries only its placement), each goodwill line's, and the confirmed placement's
 *      ("Confirmed nanny", "First week not covered");
 *    - the estimate's hours: the first-week placement's position hours, capped by the bill's own terms.
 *
 * Any read that fails or doesn't fit fails the whole view (`error`, logged by code only): the panel says "couldn't
 * load", never a short or wrong state (03's rule, handoff 5). The view carries no PaymentIntent id and no link code.
 * Server-only, deliberately NOT `"use server"`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { z } from "zod";
import type { AdminProof } from "@/lib/calls/admin-proof";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";
import { estimateHours } from "./calc";
import { readBillPanel, type BillPanel } from "./read";
import { reconcileBill, type ReconcileOutcome } from "./reconcile";

const LABEL = "balance.view";

export interface NannyName {
  readonly first: string;
  readonly full: string;
}

export interface BillView {
  readonly panel: BillPanel;
  /** By nanny id. */
  readonly nannies: Readonly<Record<string, NannyName>>;
  /** The first-week placement's nanny (the first-week line carries only its placement). */
  readonly firstWeekNannyId: string | null;
  /** The confirmed placement's nanny, once approved. */
  readonly confirmedNannyId: string | null;
  /** The estimate's hours (the first-week placement's position, capped); null with none to use. */
  readonly estimateHours: number | null;
  /** What the Stripe check did on this load. */
  readonly check: ReconcileOutcome;
}

export type BillViewResult = { readonly status: "ok"; readonly view: BillView } | { readonly status: "none" } | { readonly status: "error" };

const ERROR = Object.freeze({ status: "error" } as const);

const id = z.string().refine(isUuid);
const placementRows = z.array(z.object({ id, nanny_id: id, position_id: id.nullable() }));
const nannyRows = z.array(z.object({ id, user_id: id }));
const profileRows = z.array(z.object({ user_id: id, first_name: z.string().trim().min(1), last_name: z.string().nullable() }));
const positionRow = z.object({ hours_per_week: z.number().nullable() });

class ViewError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "ViewError";
  }
}

interface Reply {
  readonly data: unknown;
  readonly error: { readonly message: string; readonly code?: string } | null;
}

async function parsed<S extends z.ZodType>(what: string, query: PromiseLike<Reply>, schema: S): Promise<z.output<S>> {
  const { data, error } = await query;
  if (error) throw new ViewError(`${what}_read_failed`);
  const result = schema.safeParse(data);
  if (!result.success) throw new ViewError(`${what}_unexpected`);
  return result.data;
}

type Placements = z.output<typeof placementRows>;

async function readPlacements(admin: AdminClient, ids: readonly string[]): Promise<Placements> {
  if (ids.length === 0) return [];
  return parsed("placements", admin.from("nanny_placements").select("id, nanny_id, position_id").in("id", [...ids]), placementRows);
}

async function readNames(admin: AdminClient, nannyIds: readonly string[]): Promise<Record<string, NannyName>> {
  if (nannyIds.length === 0) return {};
  const nannies = await parsed("nannies", admin.from("nannies").select("id, user_id").in("id", [...nannyIds]), nannyRows);
  const userIds = nannies.map((n) => n.user_id);
  const profiles = userIds.length === 0 ? [] : await parsed("profiles", admin.from("user_profiles").select("user_id, first_name, last_name").in("user_id", userIds), profileRows);
  const names: Record<string, NannyName> = {};
  for (const nannyId of nannyIds) {
    const userId = nannies.find((n) => n.id === nannyId)?.user_id;
    const profile = profiles.find((p) => p.user_id === userId);
    if (profile === undefined) throw new ViewError("nanny_missing");
    const first = profile.first_name.trim();
    const last = profile.last_name?.trim() ?? "";
    names[nannyId] = Object.freeze({ first, full: last === "" ? first : `${first} ${last}` });
  }
  return names;
}

async function readEstimate(admin: AdminClient, panel: BillPanel, placement: Placements[number] | undefined): Promise<number | null> {
  if (panel.bill === null || placement === undefined || placement.position_id === null) return null;
  const row = await parsed("position", admin.from("nanny_positions").select("hours_per_week").eq("id", placement.position_id).maybeSingle(), positionRow.nullable());
  return estimateHours(row?.hours_per_week ?? null, panel.bill.terms);
}

const unique = (values: readonly (string | null)[]): string[] => [...new Set(values.filter((v): v is string => v !== null))];

async function viewOf(admin: AdminClient, panel: BillPanel, check: ReconcileOutcome): Promise<BillView> {
  const firstWeekPlacement = panel.lines.find((l) => l.kind === "first_week")?.placementId ?? null;
  const confirmedPlacement = panel.bill?.confirmedPlacementId ?? null;
  const placements = await readPlacements(admin, unique([firstWeekPlacement, confirmedPlacement]));
  const firstWeek = placements.find((p) => p.id === firstWeekPlacement);
  const firstWeekNannyId = firstWeek?.nanny_id ?? null;
  const confirmedNannyId = placements.find((p) => p.id === confirmedPlacement)?.nanny_id ?? null;
  const [nannies, estimate] = await Promise.all([
    readNames(admin, unique([...panel.lines.map((l) => l.nannyId), firstWeekNannyId, confirmedNannyId])),
    readEstimate(admin, panel, firstWeek),
  ]);
  return Object.freeze({ panel, nannies: Object.freeze(nannies), firstWeekNannyId, confirmedNannyId, estimateHours: estimate, check });
}

/** The Bill panel's view: Stripe checked, then the panel and its names. Never throws. */
export async function readBillView(proof: AdminProof, admin: AdminClient, parentUserId: string, now: Date): Promise<BillViewResult> {
  try {
    const check = await reconcileBill(proof, admin, parentUserId, now);
    const read = await readBillPanel(proof, admin, parentUserId);
    if (!read.ok) return ERROR;
    if (read.value === null) return { status: "none" };
    return { status: "ok", view: await viewOf(admin, read.value, check) };
  } catch (thrown) {
    logFailure(LABEL, thrown instanceof ViewError ? { code: thrown.code } : thrown);
    return ERROR;
  }
}
