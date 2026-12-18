/**
 * Names for the guarantees screen (plan 08 row `names.ts`; brief 08 §0.3, §0.8): nannies by nanny id (`nannies` →
 * `user_profiles`, 07's way) and people by user id. A missing name is "—", never a throw; a failed read is a failed
 * result, logged by code only.
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { result: { userId: "a0800000-0000-4000-8000-000000000090", error: null as string | null } },
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate.result }));

import { proveAdmin, type AdminProof } from "@/lib/calls/admin-proof";
import { fakeAdmin, type FakeAdmin, type Op } from "@/lib/payments/fake-admin.test-util";
import { familyLabel, fullName, MISSING_NAME, nameOf, readNannyNames, readPeopleNames } from "./names";

const SOPHIE = "b0800000-0000-4000-8000-000000000101";
const MIA = "b0800000-0000-4000-8000-000000000102";
const GONE = "b0800000-0000-4000-8000-000000000103";
const SOPHIE_USER = "b0800000-0000-4000-8000-000000000301";
const MIA_USER = "b0800000-0000-4000-8000-000000000302";
const BAI = "a0800000-0000-4000-8000-000000000090";

const inChunk = (op: Op): string[] => op.filters.find((f) => f[0] === "in")?.[2] as string[];
const rowsIn = (key: string, rows: Array<Record<string, unknown>>) => (op: Op) => rows.filter((r) => inChunk(op).includes(r[key] as string));

let proof: AdminProof;
let fake: FakeAdmin;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  log.mockClear();
  proof = (await proveAdmin())!;
  fake = fakeAdmin({
    nannies: rowsIn("id", [{ id: SOPHIE, user_id: SOPHIE_USER }, { id: MIA, user_id: MIA_USER }]),
    user_profiles: rowsIn("user_id", [
      { user_id: SOPHIE_USER, first_name: " Sophie ", last_name: "Taylor" },
      { user_id: MIA_USER, first_name: "Mia", last_name: null },
      { user_id: BAI, first_name: "BAI", last_name: null },
    ]),
  });
});

describe("readNannyNames", () => {
  it("throws a TypeError without a real admin proof or with a bad id, before any read", async () => {
    const lookAlike = Object.freeze({ kind: "admin_proof", userId: BAI }) as unknown as AdminProof;
    await expect(readNannyNames(lookAlike, fake.client, [SOPHIE])).rejects.toThrow(TypeError);
    await expect(readNannyNames(proof, fake.client, ["nope"])).rejects.toThrow(TypeError);
    expect(fake.ops).toHaveLength(0);
  });

  it("reads nothing for no ids", async () => {
    expect(await readNannyNames(proof, fake.client, [])).toEqual({ ok: true, value: new Map() });
    expect(fake.ops).toHaveLength(0);
  });

  it("names each nanny by her profile; one with no row is missing, shown as —", async () => {
    const names = await readNannyNames(proof, fake.client, [SOPHIE, MIA, GONE, SOPHIE]);
    expect(names.ok).toBe(true);
    if (!names.ok) return;
    expect(nameOf(names.value, SOPHIE)).toBe("Sophie Taylor");
    expect(nameOf(names.value, MIA)).toBe("Mia");
    expect(nameOf(names.value, GONE)).toBe(MISSING_NAME);
    expect(nameOf(names.value, null)).toBe("—");
    expect(inChunk(fake.ops.find((o) => o.table === "nannies")!)).toEqual([SOPHIE, MIA, GONE]);
  });

  it("a failed or odd read is a failed result, logged by code only", async () => {
    fake.readErrors.user_profiles = { message: "sophie@example.com", code: "57014" };
    expect(await readNannyNames(proof, fake.client, [SOPHIE])).toEqual({ ok: false });
    expect(JSON.stringify(log.mock.calls)).not.toContain("sophie@example.com");
    fake.readErrors.user_profiles = undefined;
    fake.reads.nannies = () => [{ id: SOPHIE, user_id: 5 }];
    expect(await readNannyNames(proof, fake.client, [SOPHIE])).toEqual({ ok: false });
  });

  it("reads 150 nannies in chunks of 100", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `c0800000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    await readNannyNames(proof, fake.client, ids);
    expect(fake.ops.filter((o) => o.table === "nannies").map((o) => inChunk(o).length)).toEqual([100, 50]);
  });
});

describe("readPeopleNames", () => {
  it("throws a TypeError without a real admin proof", async () => {
    const lookAlike = Object.freeze({ kind: "admin_proof", userId: BAI }) as unknown as AdminProof;
    await expect(readPeopleNames(lookAlike, fake.client, [BAI])).rejects.toThrow(TypeError);
  });

  it("names people by user id", async () => {
    const people = await readPeopleNames(proof, fake.client, [BAI, MIA_USER]);
    expect(people.ok && fullName(people.value.get(BAI))).toBe("BAI");
    expect(people.ok && people.value.get(MIA_USER)).toEqual({ first: "Mia", last: null });
  });

  it("a failed read is a failed result", async () => {
    fake.readErrors.user_profiles = { message: "x", code: "XX000" };
    expect(await readPeopleNames(proof, fake.client, [BAI])).toEqual({ ok: false });
  });
});

describe("labels", () => {
  it("fullName: first and last, or —", () => {
    expect(fullName({ first: "Olivia", last: "Hartley" })).toBe("Olivia Hartley");
    expect(fullName({ first: null, last: "Ahmed" })).toBe("Ahmed");
    expect(fullName({ first: " ", last: null })).toBe("—");
    expect(fullName(undefined)).toBe("—");
  });

  it("familyLabel: last name + family, else first name + family, else Unnamed family", () => {
    expect(familyLabel({ first: "Sara", last: "Ahmed" })).toBe("Ahmed family");
    expect(familyLabel({ first: "Olivia", last: " " })).toBe("Olivia family");
    expect(familyLabel({ first: null, last: null })).toBe("Unnamed family");
    expect(familyLabel(undefined)).toBe("Unnamed family");
  });
});
