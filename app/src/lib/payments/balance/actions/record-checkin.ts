"use server";

/**
 * Record a check-in for her current placement (plan 07 row B1; brief §0.7, §3), through `runBalanceAction` (R1).
 * "Checked in with the family" and "… with the nanny" each take a short note (brief §0.7) and count once
 * (`already` after); "Not happy yet — keep working" can be recorded any number of times, its note optional (G5).
 * No current placement → `no_placement`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { z } from "zod";
import { recordCheckin } from "../store";
import { balanceFail, runBalanceAction, type BalanceCommon, type BalanceFail } from "./common";

const NOTE_MAX = 500;
const OK = Object.freeze({ ok: true as const });

const note = z.string().trim().min(1).max(NOTE_MAX);
const request = z.discriminatedUnion("side", [
  z.object({ side: z.literal("family"), note }),
  z.object({ side: z.literal("nanny"), note }),
  z.object({ side: z.literal("not_happy"), note: z.string().trim().max(NOTE_MAX).nullable() }),
]);

export type RecordCheckinRequest = z.input<typeof request>;
export type RecordCheckinResult = { readonly ok: true } | BalanceFail<BalanceCommon | "already" | "no_placement">;

export async function recordBalanceCheckin(parentUserId: string, req: RecordCheckinRequest): Promise<RecordCheckinResult> {
  return runBalanceAction("record-checkin", parentUserId, req, request, async ({ proof, admin, parentUserId: parent }, input) => {
    const recorded = await recordCheckin(proof, admin, { parentUserId: parent, side: input.side, note: input.note === "" ? null : input.note });
    return recorded.status === "recorded" ? OK : balanceFail(recorded.status);
  });
}
