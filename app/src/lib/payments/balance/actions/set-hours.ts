"use server";

/**
 * Set the first week's hours (plan 07 row B1, R2; brief §0.4, §3; checks 4–5), through `runBalanceAction` (R1).
 *
 * - `edited` ("Edit hours") overrides 06's invoice and needs a reason: no reason is `invalid` at the input check,
 *   before any read.
 * - `hand` ("enter the hours") is for a first week with no invoice: it is refused (`invoice_found`) when 06's
 *   invoice for that week is in, so the invoice can only be overridden with a reason.
 * - Hours are quarter-hour steps above 0 and at most 168. After approval → `approved` (SQL).
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { z } from "zod";
import { isBillHours } from "../calc";
import { readBillPanel } from "../read";
import { setHours } from "../store";
import { balanceFail, runBalanceAction, type BalanceActing, type BalanceCommon, type BalanceFail } from "./common";

const NOTE_MAX = 500;
const OK = Object.freeze({ ok: true as const });

const hours = z.number().refine(isBillHours);
const request = z.discriminatedUnion("source", [
  z.object({ source: z.literal("edited"), hours, reason: z.string().trim().min(1).max(NOTE_MAX) }),
  z.object({ source: z.literal("hand"), hours, reason: z.string().trim().max(NOTE_MAX).nullable() }),
]);

export type SetHoursActionRequest = z.input<typeof request>;
export type SetHoursActionResult = { readonly ok: true } | BalanceFail<BalanceCommon | "approved" | "invoice_found">;

/** `hand` only while 06 has no invoice for the first week (a failed invoice read counts as none: "enter the hours"). */
async function handAllowed({ proof, admin, parentUserId }: BalanceActing): Promise<"ok" | "invoice_found" | "invalid" | "error"> {
  const read = await readBillPanel(proof, admin, parentUserId);
  if (!read.ok) return read.status;
  if (read.value === null) return "invalid";
  return read.value.firstWeek?.invoice.status === "found" ? "invoice_found" : "ok";
}

export async function setBalanceHours(parentUserId: string, req: SetHoursActionRequest): Promise<SetHoursActionResult> {
  return runBalanceAction("set-hours", parentUserId, req, request, async (acting, input) => {
    if (input.source === "hand") {
      const allowed = await handAllowed(acting);
      if (allowed !== "ok") return balanceFail(allowed);
    }
    const reason = input.reason === null || input.reason === "" ? null : input.reason;
    const set = await setHours(acting.proof, acting.admin, { parentUserId: acting.parentUserId, hours: input.hours, source: input.source, reason });
    return set.status === "set" ? OK : balanceFail(set.status);
  });
}
