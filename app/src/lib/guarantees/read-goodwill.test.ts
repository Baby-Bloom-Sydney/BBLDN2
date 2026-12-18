/**
 * `readGoodwillLog` (plan 08 row `read-goodwill.ts`; brief 08 §0.8, §9 item 9): 07's live goodwill lines across every
 * family, newest first, at most 500, each with its family (through `parent_subscriptions`), nanny and author. Shown
 * to BAI as the "Placement Guarantee" lines (F-10). 08 writes none of them.
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { result: { userId: "a0800000-0000-4000-8000-000000000090", error: null as string | null } },
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate.result }));

import { proveAdmin, type AdminProof } from "@/lib/calls/admin-proof";
import { fakeAdmin, type FakeAdmin, type Op } from "@/lib/payments/fake-admin.test-util";
import { LOG_ROWS, readGoodwillLog } from "./read-goodwill";

const BAI = "a0800000-0000-4000-8000-000000000090";
const AHMED = "b0800000-0000-4000-8000-000000000212";
const OLIVIA = "b0800000-0000-4000-8000-000000000211";
const AHMED_BILL = "b0800000-0000-4000-8000-000000000012";
const OLIVIA_BILL = "b0800000-0000-4000-8000-000000000011";
const MIA = "b0800000-0000-4000-8000-000000000102";
const MIA_USER = "b0800000-0000-4000-8000-000000000302";
const LINE_1 = "b0800000-0000-4000-8000-000000000601";
const LINE_2 = "b0800000-0000-4000-8000-000000000602";

const line = (over: Record<string, unknown> = {}) => ({
  id: LINE_1, parent_subscription_id: AHMED_BILL, nanny_id: MIA, amount_pence: 30_000,
  note: "Mia's first week, after the first nanny didn't work out", created_by: BAI, created_at: "2027-02-22T10:00:00+00:00",
  ...over,
});

const inChunk = (op: Op): unknown[] => (op.filters.find((f) => f[0] === "in")?.[2] as unknown[]) ?? [];
const rowsIn = (key: string, rows: Array<Record<string, unknown>>) => (op: Op) => rows.filter((r) => inChunk(op).includes(r[key]));

let proof: AdminProof;
let fake: FakeAdmin;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  log.mockClear();
  proof = (await proveAdmin())!;
  fake = fakeAdmin({
    bill_lines: [line(), line({ id: LINE_2, parent_subscription_id: OLIVIA_BILL, nanny_id: null, amount_pence: 45_000, note: "Extra trial week", created_by: null, created_at: "2027-02-10T10:00:00+00:00" })],
    parent_subscriptions: rowsIn("id", [{ id: AHMED_BILL, parent_user_id: AHMED }, { id: OLIVIA_BILL, parent_user_id: OLIVIA }]),
    nannies: rowsIn("id", [{ id: MIA, user_id: MIA_USER }]),
    user_profiles: rowsIn("user_id", [
      { user_id: MIA_USER, first_name: "Mia", last_name: "Jones" },
      { user_id: AHMED, first_name: "Sara", last_name: "Ahmed" },
      { user_id: OLIVIA, first_name: "Olivia", last_name: "Hartley" },
      { user_id: BAI, first_name: "BAI", last_name: null },
    ]),
  });
});

describe("readGoodwillLog", () => {
  it("throws a TypeError without a real admin proof, before any read", async () => {
    const lookAlike = Object.freeze({ kind: "admin_proof", userId: BAI }) as unknown as AdminProof;
    await expect(readGoodwillLog(lookAlike, fake.client)).rejects.toThrow(TypeError);
    expect(fake.ops).toHaveLength(0);
  });

  it("lists each live line with its date, family, nanny, amount, reason and author, in the order read", async () => {
    expect(await readGoodwillLog(proof, fake.client)).toEqual({
      status: "ok",
      truncated: false,
      entries: [
        {
          id: LINE_1, createdAt: "2027-02-22T10:00:00.000Z", parentUserId: AHMED, familyLabel: "Ahmed family", nannyName: "Mia Jones",
          amountPence: 30_000, reason: "Mia's first week, after the first nanny didn't work out", addedBy: "BAI",
        },
        {
          id: LINE_2, createdAt: "2027-02-10T10:00:00.000Z", parentUserId: OLIVIA, familyLabel: "Hartley family", nannyName: "—",
          amountPence: 45_000, reason: "Extra trial week", addedBy: "—",
        },
      ],
    });
  });

  it("asks for live goodwill lines only, newest first, one more than it shows", async () => {
    await readGoodwillLog(proof, fake.client);
    const lines = fake.ops.find((o) => o.table === "bill_lines")!;
    expect(lines.filters).toContainEqual(["eq", "kind", "goodwill"]);
    expect(lines.filters).toContainEqual(["is", "removed_at", null]);
    expect(lines.filters).toContainEqual(["order", "created_at", { ascending: false }]);
    expect(lines.filters).toContainEqual(["limit", LOG_ROWS + 1, undefined]);
    expect(fake.ops.every((o) => o.kind === "select")).toBe(true);
    expect(LOG_ROWS).toBe(500);
  });

  it("none: an empty log and no other read", async () => {
    fake.reads.bill_lines = [];
    expect(await readGoodwillLog(proof, fake.client)).toEqual({ status: "ok", truncated: false, entries: [] });
    expect(fake.ops.map((o) => o.table)).toEqual(["bill_lines"]);
  });

  it("over 500: the newest 500 and a truncated mark", async () => {
    fake.reads.bill_lines = Array.from({ length: LOG_ROWS + 1 }, (_, i) =>
      line({ id: `c0800000-0000-4000-8000-${String(i).padStart(12, "0")}` }));
    const log500 = await readGoodwillLog(proof, fake.client);
    expect(log500.status === "ok" && log500.entries.length).toBe(LOG_ROWS);
    expect(log500.status === "ok" && log500.truncated).toBe(true);
  });

  it("a failed read anywhere fails the log, logged by code only", async () => {
    for (const table of ["bill_lines", "parent_subscriptions", "nannies", "user_profiles"]) {
      fake.readErrors[table] = { message: "sara@example.com", code: "57014" };
      expect(await readGoodwillLog(proof, fake.client)).toEqual({ status: "failed" });
      fake.readErrors[table] = undefined;
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain("sara@example.com");
  });

  it("a line that doesn't fit, or a bill that can't be found, fails the log", async () => {
    fake.reads.bill_lines = [line({ amount_pence: 0 })];
    expect(await readGoodwillLog(proof, fake.client)).toEqual({ status: "failed" });
    fake.reads.bill_lines = [line()];
    fake.reads.parent_subscriptions = () => [];
    expect(await readGoodwillLog(proof, fake.client)).toEqual({ status: "failed" });
  });

  it("a thrown read fails the log", async () => {
    fake.reads.bill_lines = () => {
      throw new Error("socket");
    };
    expect(await readGoodwillLog(proof, fake.client)).toEqual({ status: "failed" });
  });
});
