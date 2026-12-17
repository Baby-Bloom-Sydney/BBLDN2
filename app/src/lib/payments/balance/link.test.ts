/**
 * The bill's payment link (plan 07 row `link.ts`, §0.10–0.11): a 256-bit code (03's form, 43 characters), kept once
 * stored, so a Resend sends the same link; `<SITE_URL>/balance/<code>`. After the email is out, `bill_link_sent`
 * stores the code and counts the send; a stored code other than the one emailed is reported, never hidden.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const gate = vi.hoisted(() => ({ result: { userId: "a0700000-0000-4000-8000-000000000090", error: null as string | null } }));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => gate.result }));

import { proveAdmin, type AdminProof } from "@/lib/calls/admin-proof";
import { SITE_URL } from "@/lib/constants";
import { isDepositCode } from "@/lib/deposit/code";
import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { balanceLinkUrl, linkCodeFor, newBalanceCode, recordLinkSent } from "./link";

const PARENT = "b0700000-0000-4000-8000-000000000011";
const ADMIN = "a0700000-0000-4000-8000-000000000090";
const STORED = "S".repeat(43);
const FRESH = "F".repeat(43);

let proof: AdminProof;
let fake: FakeAdmin;
beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const p = await proveAdmin();
  if (!p) throw new Error("no admin proof");
  proof = p;
  fake = fakeAdmin();
});

describe("newBalanceCode", () => {
  it("is a 43-character code from 32 random bytes, different each time", () => {
    const a = newBalanceCode();
    const b = newBalanceCode();
    expect(isDepositCode(a)).toBe(true);
    expect(a).toHaveLength(43);
    expect(a).not.toBe(b);
  });
});

describe("balanceLinkUrl", () => {
  it("is <SITE_URL>/balance/<code>", () => {
    expect(balanceLinkUrl(STORED)).toBe(`${SITE_URL}/balance/${STORED}`);
  });

  it("refuses anything that is not a code", () => {
    expect(() => balanceLinkUrl("../deposit/x")).toThrow(RangeError);
  });
});

describe("linkCodeFor (the code and the failure reason)", () => {
  it("reuses the stored code, so a Resend sends the same link", async () => {
    fake.reads.parent_subscriptions = { bill_link_code: STORED, bill_failure_reason: null };
    expect(await linkCodeFor(fake.client, PARENT)).toEqual({ ok: true, code: STORED, failureReason: null });
    const read = fake.ops[0];
    expect(read.table).toBe("parent_subscriptions");
    expect(read.filters).toContainEqual(["eq", "parent_user_id", PARENT]);
  });

  it("makes a new code when none is stored", async () => {
    fake.reads.parent_subscriptions = { bill_link_code: null, bill_failure_reason: null };
    const got = await linkCodeFor(fake.client, PARENT);
    expect(got.ok && isDepositCode(got.code)).toBe(true);
  });

  it("carries the bill's failure reason, so a Resend uses the same wording", async () => {
    fake.reads.parent_subscriptions = { bill_link_code: STORED, bill_failure_reason: "authentication_required" };
    expect(await linkCodeFor(fake.client, PARENT)).toEqual({ ok: true, code: STORED, failureReason: "authentication_required" });
  });

  it.each([
    ["a failed read", () => { fake.readErrors.parent_subscriptions = { message: "boom" }; }],
    ["no family row", () => { fake.reads.parent_subscriptions = null; }],
    ["a stored value that is not a code", () => { fake.reads.parent_subscriptions = { bill_link_code: "short", bill_failure_reason: null }; }],
  ])("%s → not ok", async (_label, arrange) => {
    arrange();
    expect(await linkCodeFor(fake.client, PARENT)).toEqual({ ok: false });
  });

  it("refuses a parent id that is not a uuid before any read", async () => {
    expect(await linkCodeFor(fake.client, "nope")).toEqual({ ok: false });
    expect(fake.ops).toHaveLength(0);
  });
});

describe("recordLinkSent", () => {
  it("stores and counts through bill_link_sent with the proof's user", async () => {
    fake.rpcResults.bill_link_sent = { data: { status: "sent", code: FRESH, count: 1 }, error: null };
    expect(await recordLinkSent(proof, fake.client, PARENT, FRESH)).toEqual({ status: "sent", code: FRESH, count: 1 });
    expect(fake.rpcCalls).toEqual([{ fn: "bill_link_sent", args: { p_parent: PARENT, p_code: FRESH, p_actor: ADMIN } }]);
  });

  it("a stored code other than the one emailed → code_changed", async () => {
    fake.rpcResults.bill_link_sent = { data: { status: "sent", code: STORED, count: 2 }, error: null };
    expect(await recordLinkSent(proof, fake.client, PARENT, FRESH)).toEqual({ status: "code_changed", count: 2 });
  });

  it("passes a refusal through", async () => {
    fake.rpcResults.bill_link_sent = { data: { status: "in_flight" }, error: null };
    expect(await recordLinkSent(proof, fake.client, PARENT, FRESH)).toEqual({ status: "in_flight" });
  });
});
