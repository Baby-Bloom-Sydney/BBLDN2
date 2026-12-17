/**
 * The gate the eight bill actions share (plan 07 R1, row B1; ledger + B16; 03's `deposit-actions.ts` pattern). A
 * `"use server"` file may export only async functions, so the helpers live here. Server-only, deliberately NOT
 * `"use server"`.
 *
 * Each action runs through `runBalanceAction`, in this order:
 * 1. The flag (`balanceEnabled()`): off → `balance_disabled`, with no admin check and no client.
 * 2. `proveAdmin()` (`requireAdmin()`): no admin → `not_admin`.
 * 3. The parent id (a uuid) and the request, parsed with zod → `invalid`.
 * 4. The body on the service-role client. A throw → `error`, logged by the action's name and a code only.
 * 5. The family's page is revalidated once 1–3 pass, whatever the body answers. A refusal at 1–3 reads, writes and
 *    revalidates nothing.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { proveAdmin, type AdminProof } from "@/lib/calls/admin-proof";
import { uuid } from "@/lib/calls/zod-parts";
import { logFailure, type AdminClient } from "@/lib/cohorts/db";
import { balanceEnabled } from "@/lib/features/flags";
import { createAdminClient } from "@/lib/supabase/admin";

export type BalanceFail<E extends string> = { readonly ok: false; readonly error: E };
/** What any bill action can answer before or around its own work. */
export type BalanceCommon = "balance_disabled" | "not_admin" | "invalid" | "error";

export interface BalanceActing {
  readonly proof: AdminProof;
  readonly admin: AdminClient;
  readonly parentUserId: string;
}

/** The request of an action that takes nothing but the parent id. */
export const NO_INPUT = z.undefined();

export function balanceFail<E extends string>(error: E): BalanceFail<E> {
  return Object.freeze({ ok: false as const, error });
}

/** R1: the flag, the admin, the input, then the body; see the file header. */
export async function runBalanceAction<S extends z.ZodType, T>(
  label: string,
  parentUserId: unknown,
  input: unknown,
  schema: S,
  body: (acting: BalanceActing, input: z.output<S>) => Promise<T>,
): Promise<T | BalanceFail<BalanceCommon>> {
  if (!balanceEnabled()) return balanceFail("balance_disabled");
  const proof = await proveAdmin();
  if (proof === null) return balanceFail("not_admin");
  const parent = uuid.safeParse(parentUserId);
  const request = schema.safeParse(input);
  if (!parent.success || !request.success) return balanceFail("invalid");
  try {
    return await body({ proof, admin: createAdminClient(), parentUserId: parent.data }, request.data);
  } catch (thrown) {
    logFailure(`balance action ${label}`, thrown);
    return balanceFail("error");
  } finally {
    revalidate(parent.data);
  }
}

/** A revalidate that fails is logged, never thrown: it must not replace the body's answer (a charge already taken). */
function revalidate(parentUserId: string): void {
  try {
    revalidatePath(`/admin/users/${parentUserId}/subscription`);
  } catch (thrown) {
    logFailure("balance action revalidate", thrown);
  }
}
