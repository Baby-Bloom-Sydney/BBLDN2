/**
 * The placement hook (plan 07 R9, §0.1–0.2, §6). `_createPlacement` calls `onPlacement` once, after
 * `openDfyAccess` and the cross-reference writes; it never throws and never fails a placement.
 *
 * - Flag off (`balanceEnabled()`) → returns before any read: today exactly.
 * - Flag on → the bill's first-week line with today's terms (`bill_add_first_week`; the bill keeps its own copy).
 *   Only on `created`: read what the estimate email needs (her name and address, the nanny's name, the start date,
 *   the position's weekly hours, the deposit), build it, then claim the one email (`bill_mark_estimate_sent`) and
 *   send it. A failed read, a row that doesn't fit or an email that can't be built skips it before the claim, so the
 *   claim is never burned by those; the line stands either way. A send that fails after the claim is logged.
 * - `exists` / `confirmed` / `not_dfy` are quiet; anything else is logged by code only (no names, no addresses).
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { z } from "zod";
import { isLondonDate } from "@/lib/cohorts/dates";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";
import { sendEmail } from "@/lib/email/resend";
import { balanceEstimateEmail } from "@/lib/email/templates/balance-estimate";
import { balanceEnabled } from "@/lib/features/flags";
import type { DepositState } from "./calc";
import { addFirstWeek, markEstimateSent } from "./store";
import { currentTerms, type BillTerms } from "./terms";

const LABEL = "balance.first_week";
const EMAIL_TYPE = "balance_estimate";
const EMAIL_MAX = 320;

const id = z.string().refine(isUuid);
const placementRow = z.object({ id, parent_id: id, nanny_id: id, position_id: id.nullable(), start_date: z.string().nullable() });
const parentRow = z.object({ user_id: id });
const nannyRow = z.object({ user_id: id });
const positionRow = z.object({ hours_per_week: z.number().nullable() });
const depositRow = z.object({ deposit_pence: z.number().int().min(0).nullable(), deposit_paid_at: z.string().nullable(), deposit_refunded_at: z.string().nullable() });
const familyProfile = z.object({ first_name: z.string().nullable(), email: z.string().min(3).max(EMAIL_MAX).includes("@") });
const nannyProfile = z.object({ first_name: z.string().trim().min(1), last_name: z.string().nullable() });

interface Reply {
  readonly data: unknown;
  readonly error: { readonly message: string; readonly code?: string } | null;
}

/** A row's skip reason: it couldn't be read, or it wasn't there / didn't fit. */
class Skip extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "Skip";
  }
}

/** One row, parsed; a failed read, no row or a row that doesn't fit throws `Skip` (its code says which). */
async function one<S extends z.ZodType>(what: string, query: PromiseLike<Reply>, schema: S): Promise<z.output<S>> {
  const { data, error } = await query;
  if (error) throw new Skip(`${what}_read_failed`);
  const parsed = schema.safeParse(data);
  if (data === null || !parsed.success) throw new Skip(`${what}_missing`);
  return parsed.data;
}

interface Placement {
  readonly id: string;
  readonly parentUserId: string;
  readonly nannyId: string;
  readonly positionId: string | null;
  readonly startDate: string | null;
}

async function readPlacement(admin: AdminClient, placementId: string): Promise<Placement> {
  const p = await one("placement", admin.from("nanny_placements").select("id, parent_id, nanny_id, position_id, start_date").eq("id", placementId).maybeSingle(), placementRow);
  const parent = await one("parent", admin.from("parents").select("user_id").eq("id", p.parent_id).maybeSingle(), parentRow);
  const startDate = p.start_date !== null && isLondonDate(p.start_date) ? p.start_date : null;
  return { id: p.id, parentUserId: parent.user_id, nannyId: p.nanny_id, positionId: p.position_id, startDate };
}

interface EstimateFacts {
  readonly to: string;
  readonly firstName: string | null;
  readonly nannyFirstName: string;
  readonly nannyLastName: string | null;
  readonly startDate: string;
  readonly hoursPerWeek: number | null;
  readonly deposit: DepositState;
}

async function readHours(admin: AdminClient, positionId: string | null): Promise<number | null> {
  if (positionId === null) return null;
  const { data, error } = await admin.from("nanny_positions").select("hours_per_week").eq("id", positionId).maybeSingle();
  if (error) throw new Skip("position_read_failed");
  if (data === null) return null;
  const parsed = positionRow.safeParse(data);
  if (!parsed.success) throw new Skip("position_malformed");
  return parsed.data.hours_per_week;
}

async function readNannyName(admin: AdminClient, nannyId: string): Promise<z.output<typeof nannyProfile>> {
  const nanny = await one("nanny", admin.from("nannies").select("user_id").eq("id", nannyId).maybeSingle(), nannyRow);
  return one("nanny_profile", admin.from("user_profiles").select("first_name, last_name").eq("user_id", nanny.user_id).maybeSingle(), nannyProfile);
}

/** Everything the estimate email needs, or `Skip`. */
async function readFacts(admin: AdminClient, p: Placement): Promise<EstimateFacts> {
  if (p.startDate === null) throw new Skip("no_start");
  const [family, nanny, hoursPerWeek, deposit] = await Promise.all([
    one("family_profile", admin.from("user_profiles").select("first_name, email").eq("user_id", p.parentUserId).maybeSingle(), familyProfile),
    readNannyName(admin, p.nannyId),
    readHours(admin, p.positionId),
    one("deposit", admin.from("parent_subscriptions").select("deposit_pence, deposit_paid_at, deposit_refunded_at").eq("parent_user_id", p.parentUserId).maybeSingle(), depositRow),
  ]);
  return {
    to: family.email, firstName: family.first_name, nannyFirstName: nanny.first_name, nannyLastName: nanny.last_name,
    startDate: p.startDate, hoursPerWeek,
    deposit: { depositPence: deposit.deposit_pence, depositPaid: deposit.deposit_paid_at !== null, depositRefunded: deposit.deposit_refunded_at !== null },
  };
}

/** Reads, builds, claims, then sends the one estimate email. */
async function sendEstimate(admin: AdminClient, p: Placement, terms: BillTerms): Promise<void> {
  const facts = await readFacts(admin, p);
  const { subject, html } = balanceEstimateEmail({
    firstName: facts.firstName, nannyFirstName: facts.nannyFirstName, nannyLastName: facts.nannyLastName,
    startDate: facts.startDate, terms, deposit: facts.deposit, hoursPerWeek: facts.hoursPerWeek,
  });
  const claim = await markEstimateSent(admin, p.parentUserId);
  if (claim.status !== "claimed") {
    if (claim.status !== "already") logFailure(LABEL, { code: `claim_${claim.status}` });
    return;
  }
  const sent = await sendEmail({ to: facts.to, subject, html, emailType: EMAIL_TYPE, recipientUserId: p.parentUserId });
  if (!sent.success) logFailure(LABEL, { code: "send_failed" });
}

async function openFirstWeek(admin: AdminClient, placementId: string): Promise<void> {
  const placement = await readPlacement(admin, placementId);
  const added = await addFirstWeek(admin, { parentUserId: placement.parentUserId, placementId, terms: currentTerms() });
  if (added.status === "invalid" || added.status === "error") logFailure(LABEL, { code: `line_${added.status}` });
  if (added.status !== "created") return;
  await sendEstimate(admin, placement, added.terms);
}

/** The placement hook. Flag off → nothing. Never throws. */
export async function onPlacement(admin: AdminClient, placementId: string): Promise<void> {
  if (!balanceEnabled()) return;
  if (!isUuid(placementId)) {
    logFailure(LABEL, { code: "invalid_placement" });
    return;
  }
  try {
    await openFirstWeek(admin, placementId);
  } catch (thrown) {
    logFailure(LABEL, thrown instanceof Skip ? { code: thrown.code } : thrown);
  }
}
