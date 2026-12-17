"use server";

/**
 * Add a goodwill line (plan 07 row B1; brief §0.5, §3; check 6), through `runBalanceAction` (R1). The form offers only
 * the goodwill kind and this action refuses any other (`trial_shift` included): a Trial Shift never makes a line. The
 * amount is BAI's, in whole pence above 0; the reason is 1–500 characters. The line names no nanny: its reason says
 * who it is for (brief §0.5's example). Before approval only (`approved` after).
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { z } from "zod";
import { addGoodwill } from "../store";
import { balanceFail, runBalanceAction, type BalanceCommon, type BalanceFail } from "./common";

const NOTE_MAX = 500;
/** `bill_lines.amount_pence` is a Postgres integer. */
const INT4_MAX = 2_147_483_647;
const OK = Object.freeze({ ok: true as const });

const request = z.object({
  kind: z.literal("goodwill"),
  pence: z.number().int().min(1).max(INT4_MAX),
  note: z.string().trim().min(1).max(NOTE_MAX),
});

export type AddGoodwillRequest = z.input<typeof request>;
export type AddGoodwillResult = { readonly ok: true } | BalanceFail<BalanceCommon | "approved" | "not_dfy">;

export async function addBalanceGoodwill(parentUserId: string, req: AddGoodwillRequest): Promise<AddGoodwillResult> {
  return runBalanceAction("add-goodwill", parentUserId, req, request, async ({ proof, admin, parentUserId: parent }, input) => {
    const added = await addGoodwill(proof, admin, { parentUserId: parent, pence: input.pence, note: input.note, nannyId: null });
    return added.status === "added" ? OK : balanceFail(added.status);
  });
}
