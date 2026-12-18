/**
 * Names for the guarantees screen (plan 08 row `names.ts`; brief 08 §0.3, §0.8). Server-only, deliberately NOT
 * `"use server"`. Read-only.
 *
 * - Nannies by nanny id: `nannies` → `user_profiles` (07's way, `src/lib/payments/balance/view.ts`).
 * - People by user id (the family, the admin who added a line): `user_profiles` first and last name only.
 * - An `AdminProof` first: without a real one it throws a TypeError before any read.
 * - By ids in chunks of 100 (`allPagesByIds`); every row zod-parsed. A failed read, or a row that doesn't fit, is a
 *   failed result, logged by code only. A missing name is "—", never a throw.
 *
 * BB-wave2-231126/b08, 2026-12-18.
 */

import { z } from "zod";
import { isAdminProof, type AdminProof } from "@/lib/calls/admin-proof";
import { allPagesByIds, dbOk, DB_FAILED, logFailure, type AdminClient, type DbResult } from "@/lib/cohorts/db";
import { isUuid } from "@/lib/deposit/code";

export const MISSING_NAME = "—";

export interface PersonName {
  readonly first: string | null;
  readonly last: string | null;
}

const LABEL = "guarantees.names";
const id = z.string().refine(isUuid);
const nannyRows = z.array(z.object({ id, user_id: id }));
const profileRows = z.array(z.object({ user_id: id, first_name: z.string().nullable(), last_name: z.string().nullable() }));

const tidy = (value: string | null): string | null => {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

/** "First Last", either alone, or "—". */
export function fullName(person: PersonName | undefined): string {
  const parts = [tidy(person?.first ?? null), tidy(person?.last ?? null)].filter((p): p is string => p !== null);
  return parts.length === 0 ? MISSING_NAME : parts.join(" ");
}

/** "Ahmed family": the last name, else the first name, else "Unnamed family". */
export function familyLabel(person: PersonName | undefined): string {
  const name = tidy(person?.last ?? null) ?? tidy(person?.first ?? null);
  return name === null ? "Unnamed family" : `${name} family`;
}

/** A name from a read, or "—" (no id, or no name found). */
export const nameOf = (names: ReadonlyMap<string, string>, key: string | null): string =>
  key === null ? MISSING_NAME : names.get(key) ?? MISSING_NAME;

function checked(proof: AdminProof, ids: readonly string[]): string[] {
  if (!isAdminProof(proof)) throw new TypeError("an admin proof is required (proveAdmin)");
  if (!ids.every(isUuid)) throw new TypeError("ids must be uuids");
  return [...new Set(ids)];
}

async function readParsed<S extends z.ZodType>(label: string, ids: readonly string[], schema: S, page: Parameters<typeof allPagesByIds>[2]): Promise<DbResult<z.output<S>>> {
  const rows = await allPagesByIds(label, ids, page);
  if (!rows.ok) return DB_FAILED;
  const parsed = schema.safeParse(rows.value);
  if (!parsed.success) {
    logFailure(label, { code: "unexpected_row" });
    return DB_FAILED;
  }
  return dbOk(parsed.data);
}

async function profiles(admin: AdminClient, userIds: readonly string[]): Promise<DbResult<ReadonlyMap<string, PersonName>>> {
  const rows = await readParsed(`${LABEL}.profiles`, userIds, profileRows, (chunk) => (from, to) =>
    admin.from("user_profiles").select("user_id, first_name, last_name").in("user_id", [...chunk])
      .order("user_id", { ascending: true }).range(from, to));
  if (!rows.ok) return DB_FAILED;
  return dbOk(new Map(rows.value.map((p) => [p.user_id, Object.freeze({ first: p.first_name, last: p.last_name })])));
}

/** People's names by user id. */
export async function readPeopleNames(proof: AdminProof, admin: AdminClient, userIds: readonly string[]): Promise<DbResult<ReadonlyMap<string, PersonName>>> {
  const ids = checked(proof, userIds);
  if (ids.length === 0) return dbOk(new Map());
  try {
    return await profiles(admin, ids);
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return DB_FAILED;
  }
}

async function nannyNames(admin: AdminClient, ids: readonly string[]): Promise<DbResult<ReadonlyMap<string, string>>> {
  const nannies = await readParsed(`${LABEL}.nannies`, ids, nannyRows, (chunk) => (from, to) =>
    admin.from("nannies").select("id, user_id").in("id", [...chunk]).order("id", { ascending: true }).range(from, to));
  if (!nannies.ok) return DB_FAILED;
  const people = await profiles(admin, [...new Set(nannies.value.map((n) => n.user_id))]);
  if (!people.ok) return DB_FAILED;
  const names = new Map<string, string>();
  for (const nanny of nannies.value) {
    const name = fullName(people.value.get(nanny.user_id));
    if (name !== MISSING_NAME) names.set(nanny.id, name);
  }
  return dbOk(names);
}

/** Nannies' full names by nanny id; a nanny with no name is left out (`nameOf` shows "—"). */
export async function readNannyNames(proof: AdminProof, admin: AdminClient, nannyIds: readonly string[]): Promise<DbResult<ReadonlyMap<string, string>>> {
  const ids = checked(proof, nannyIds);
  if (ids.length === 0) return dbOk(new Map());
  try {
    return await nannyNames(admin, ids);
  } catch (thrown) {
    logFailure(LABEL, thrown);
    return DB_FAILED;
  }
}
