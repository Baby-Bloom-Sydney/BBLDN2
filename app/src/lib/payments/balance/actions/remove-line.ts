"use server";

/**
 * Remove a goodwill line (plan 07 row B1; brief §0.5, §3; check 6), through `runBalanceAction` (R1). Before approval
 * only (`approved` after); a first-week line, or a line not on her bill, is `invalid` in SQL; a second remove is still
 * `removed`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { z } from "zod";
import { uuid } from "@/lib/calls/zod-parts";
import { removeLine } from "../store";
import { balanceFail, runBalanceAction, type BalanceCommon, type BalanceFail } from "./common";

const OK = Object.freeze({ ok: true as const });
const request = z.object({ lineId: uuid });

export type RemoveLineRequest = z.input<typeof request>;
export type RemoveLineActionResult = { readonly ok: true } | BalanceFail<BalanceCommon | "approved">;

export async function removeBalanceLine(parentUserId: string, req: RemoveLineRequest): Promise<RemoveLineActionResult> {
  return runBalanceAction("remove-line", parentUserId, req, request, async ({ proof, admin, parentUserId: parent }, input) => {
    const removed = await removeLine(proof, admin, { parentUserId: parent, lineId: input.lineId });
    return removed.status === "removed" ? OK : balanceFail(removed.status);
  });
}
