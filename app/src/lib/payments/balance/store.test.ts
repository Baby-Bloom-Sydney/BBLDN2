/**
 * Amendment 22's functions, typed (plan 07 row `store.ts`, §6). Each wrapper sends the function's exact parameter names,
 * checks its input before any call, and maps every jsonb reply to a closed, frozen union; an RPC error or a reply that
 * doesn't fit is `error`, logged by code. BAI's acts take an admin proof and send its user as the actor.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const gate = vi.hoisted(() => ({ result: { userId: "a0700000-0000-4000-8000-000000000090", error: null as string | null } }));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => gate.result }));

import { proveAdmin, type AdminProof } from "@/lib/calls/admin-proof";
import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import {
  addFirstWeek,
  addGoodwill,
  approveBill,
  claimBill,
  closeBill,
  linkSent,
  markEstimateSent,
  recordCheckin,
  recordResult,
  releaseClaim,
  removeLine,
  setHours,
  storeIntent,
} from "./store";
import { currentTerms } from "./terms";

const ADMIN = "a0700000-0000-4000-8000-000000000090";
const PARENT = "b0700000-0000-4000-8000-000000000011";
const PLACEMENT = "c0700000-0000-4000-8000-000000000411";
const LINE = "d0700000-0000-4000-8000-000000000001";
const NANNY = "e0700000-0000-4000-8000-000000000101";
const CODE = "A".repeat(43);

let admin: AdminProof;
let fake: FakeAdmin;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  log.mockClear();
  const p = await proveAdmin();
  if (!p) throw new Error("no admin proof");
  admin = p;
  fake = fakeAdmin();
});

const LOOK_ALIKE = Object.freeze({ kind: "admin_proof", userId: ADMIN }) as unknown as AdminProof;
const answer = (fn: string, data: unknown) => {
  fake.rpcResults[fn] = { data, error: null };
};
const logged = () => JSON.stringify(log.mock.calls);

describe("addFirstWeek", () => {
  const req = () => ({ parentUserId: PARENT, placementId: PLACEMENT, terms: currentTerms() });

  it("sends the terms copy to bill_add_first_week", async () => {
    answer("bill_add_first_week", { status: "exists", line_id: LINE });
    await addFirstWeek(fake.client, req());
    const t = currentTerms();
    expect(fake.rpcCalls).toEqual([
      {
        fn: "bill_add_first_week",
        args: { p_parent: PARENT, p_placement: PLACEMENT, p_fee_pence: t.feePence, p_flat_hourly_pence: t.flatHourlyPence, p_max_hours: t.maxHours },
      },
    ]);
  });

  it("created → the line and the bill's own terms (numeric hours as a string too)", async () => {
    answer("bill_add_first_week", { status: "created", line_id: LINE, fee_pence: 150_000, flat_hourly_pence: 2_000, max_hours: "37.5" });
    const r = await addFirstWeek(fake.client, req());
    expect(r).toEqual({ status: "created", lineId: LINE, terms: { feePence: 150_000, flatHourlyPence: 2_000, maxHours: 37.5 } });
    expect(Object.isFrozen(r)).toBe(true);
  });

  it.each([
    [{ status: "exists", line_id: LINE }, { status: "exists", lineId: LINE }],
    [{ status: "confirmed", confirmed_placement_id: PLACEMENT }, { status: "confirmed", confirmedPlacementId: PLACEMENT }],
    [{ status: "confirmed", confirmed_placement_id: null }, { status: "confirmed", confirmedPlacementId: null }],
    [{ status: "not_dfy" }, { status: "not_dfy" }],
    [{ status: "invalid" }, { status: "invalid" }],
  ])("maps %j", async (reply, expected) => {
    answer("bill_add_first_week", reply);
    expect(await addFirstWeek(fake.client, req())).toEqual(expected);
  });

  it("a created reply with no usable terms is an error", async () => {
    answer("bill_add_first_week", { status: "created", line_id: LINE, fee_pence: null, flat_hourly_pence: 2_000, max_hours: 37.5 });
    expect(await addFirstWeek(fake.client, req())).toEqual({ status: "error" });
    expect(logged()).toContain("unexpected_reply");
  });

  it.each([
    ["a bad parent", { parentUserId: "nope" }],
    ["a bad placement", { placementId: "nope" }],
    ["a fractional fee", { terms: { ...currentTerms(), feePence: 1.5 } }],
    ["no cap", { terms: { ...currentTerms(), maxHours: 0 } }],
    ["a cap finer than tenths", { terms: { ...currentTerms(), maxHours: 37.55 } }],
  ])("refuses %s before any call", async (_label, over) => {
    expect(await addFirstWeek(fake.client, { ...req(), ...over })).toEqual({ status: "invalid" });
    expect(fake.rpcCalls).toEqual([]);
  });

  it("every cap in tenths from 0.1 to 168 is sent (no float refusal)", async () => {
    answer("bill_add_first_week", { status: "exists", line_id: LINE });
    const caps = Array.from({ length: 1680 }, (_, i) => Number(((i + 1) / 10).toFixed(1)));
    for (const maxHours of caps) await addFirstWeek(fake.client, { ...req(), terms: { ...currentTerms(), maxHours } });
    expect(fake.rpcCalls.map((c) => (c.args as { p_max_hours: number }).p_max_hours)).toEqual(caps);
  });

  it("an RPC error or a throw → error, logged by code only", async () => {
    fake.rpcResults.bill_add_first_week = { data: null, error: { message: "family Olivia", code: "57014" } };
    expect(await addFirstWeek(fake.client, req())).toEqual({ status: "error" });
    expect(logged()).toContain("57014");
    expect(logged()).not.toContain("Olivia");
  });
});

describe("markEstimateSent", () => {
  it.each(["claimed", "already", "invalid"])("%s", async (status) => {
    answer("bill_mark_estimate_sent", { status });
    expect(await markEstimateSent(fake.client, PARENT)).toEqual({ status });
    expect(fake.rpcCalls[0]).toEqual({ fn: "bill_mark_estimate_sent", args: { p_parent: PARENT } });
  });

  it("a bad id is refused before any call; an odd reply is an error", async () => {
    expect(await markEstimateSent(fake.client, "x")).toEqual({ status: "invalid" });
    expect(fake.rpcCalls).toEqual([]);
    answer("bill_mark_estimate_sent", { status: "sent" });
    expect(await markEstimateSent(fake.client, PARENT)).toEqual({ status: "error" });
  });
});

describe("BAI's line acts: addGoodwill, removeLine, setHours, recordCheckin", () => {
  it("addGoodwill sends the proof's user as the actor and a trimmed note", async () => {
    answer("bill_add_goodwill", { status: "added", line_id: LINE });
    const r = await addGoodwill(admin, fake.client, { parentUserId: PARENT, pence: 30_000, note: "  Left early  ", nannyId: NANNY });
    expect(r).toEqual({ status: "added", lineId: LINE });
    expect(fake.rpcCalls[0]).toEqual({
      fn: "bill_add_goodwill",
      args: { p_parent: PARENT, p_pence: 30_000, p_note: "Left early", p_nanny: NANNY, p_actor: ADMIN },
    });
  });

  it.each([
    ["a look-alike proof", LOOK_ALIKE, {}],
    ["no pence", null, { pence: 0 }],
    ["fractional pence", null, { pence: 1.5 }],
    ["a blank note", null, { note: "   " }],
    ["a long note", null, { note: "x".repeat(501) }],
    ["a bad nanny id", null, { nannyId: "n" }],
  ])("addGoodwill refuses %s before any call", async (_label, proof, over) => {
    const req = { parentUserId: PARENT, pence: 100, note: "ok", nannyId: null, ...over };
    expect(await addGoodwill(proof ?? admin, fake.client, req)).toEqual({ status: "invalid" });
    expect(fake.rpcCalls).toEqual([]);
  });

  it.each(["approved", "not_dfy", "invalid"])("addGoodwill maps %s", async (status) => {
    answer("bill_add_goodwill", { status });
    expect(await addGoodwill(admin, fake.client, { parentUserId: PARENT, pence: 100, note: "ok", nannyId: null })).toEqual({ status });
  });

  it("removeLine", async () => {
    answer("bill_remove_line", { status: "removed" });
    expect(await removeLine(admin, fake.client, { parentUserId: PARENT, lineId: LINE })).toEqual({ status: "removed" });
    expect(fake.rpcCalls[0]).toEqual({ fn: "bill_remove_line", args: { p_parent: PARENT, p_line: LINE, p_actor: ADMIN } });
    answer("bill_remove_line", { status: "approved" });
    expect(await removeLine(admin, fake.client, { parentUserId: PARENT, lineId: LINE })).toEqual({ status: "approved" });
    expect(await removeLine(admin, fake.client, { parentUserId: PARENT, lineId: "x" })).toEqual({ status: "invalid" });
    expect(await removeLine(LOOK_ALIKE, fake.client, { parentUserId: PARENT, lineId: LINE })).toEqual({ status: "invalid" });
    expect(fake.rpcCalls).toHaveLength(2);
  });

  it("setHours: edited needs a reason; quarter steps in (0, 168]", async () => {
    answer("bill_set_hours", { status: "set" });
    expect(await setHours(admin, fake.client, { parentUserId: PARENT, hours: 30, source: "edited", reason: " Missed Friday " })).toEqual({ status: "set" });
    expect(fake.rpcCalls[0]).toEqual({
      fn: "bill_set_hours",
      args: { p_parent: PARENT, p_hours: 30, p_source: "edited", p_reason: "Missed Friday", p_actor: ADMIN },
    });
    expect(await setHours(admin, fake.client, { parentUserId: PARENT, hours: 28, source: "hand", reason: null })).toEqual({ status: "set" });
    expect(fake.rpcCalls[1]?.args).toMatchObject({ p_source: "hand", p_reason: null });
    for (const bad of [
      { hours: 30, source: "edited" as const, reason: null },
      { hours: 30, source: "edited" as const, reason: "  " },
      { hours: 27.3, source: "hand" as const, reason: null },
      { hours: 169, source: "hand" as const, reason: null },
      { hours: 28, source: "hand" as const, reason: "x".repeat(501) },
    ]) {
      expect(await setHours(admin, fake.client, { parentUserId: PARENT, ...bad })).toEqual({ status: "invalid" });
    }
    expect(fake.rpcCalls).toHaveLength(2);
  });

  it("recordCheckin", async () => {
    answer("bill_record_checkin", { status: "recorded", checkin_id: LINE });
    expect(await recordCheckin(admin, fake.client, { parentUserId: PARENT, side: "family", note: "  Happy " })).toEqual({ status: "recorded", checkinId: LINE });
    expect(fake.rpcCalls[0]).toEqual({ fn: "bill_record_checkin", args: { p_parent: PARENT, p_side: "family", p_note: "Happy", p_actor: ADMIN } });
    for (const status of ["already", "no_placement", "invalid"]) {
      answer("bill_record_checkin", { status });
      expect(await recordCheckin(admin, fake.client, { parentUserId: PARENT, side: "nanny", note: null })).toEqual({ status });
    }
    expect(await recordCheckin(admin, fake.client, { parentUserId: PARENT, side: "happy" as "family", note: null })).toEqual({ status: "invalid" });
  });
});

describe("approveBill", () => {
  it("sends the invoice hours and numbers; maps approved with the frozen amounts", async () => {
    answer("bill_approve", { status: "approved", due_pence: 79_000, owed_back_pence: 0, first_week_pence: 56_000, confirmed_placement_id: PLACEMENT });
    const r = await approveBill(admin, fake.client, { parentUserId: PARENT, invoiceHours: 28, invoiceNumbers: ["INV-1"] });
    expect(r).toEqual({ status: "approved", duePence: 79_000, owedBackPence: 0, firstWeekPence: 56_000, confirmedPlacementId: PLACEMENT });
    expect(fake.rpcCalls[0]).toEqual({
      fn: "bill_approve",
      args: { p_parent: PARENT, p_invoice_hours: 28, p_invoice_numbers: ["INV-1"], p_actor: ADMIN },
    });
  });

  it.each(["already", "not_due", "checkins_missing", "hours_missing", "invalid"])("maps %s", async (status) => {
    answer("bill_approve", { status });
    expect(await approveBill(admin, fake.client, { parentUserId: PARENT, invoiceHours: null, invoiceNumbers: null })).toEqual({ status });
  });

  it.each([
    ["27.3 hours", { invoiceHours: 27.3 }],
    ["21 invoice numbers", { invoiceNumbers: Array.from({ length: 21 }, (_v, i) => `INV-${i}`) }],
    ["a blank invoice number", { invoiceNumbers: [""] }],
  ])("refuses %s before any call", async (_label, over) => {
    expect(await approveBill(admin, fake.client, { parentUserId: PARENT, invoiceHours: 28, invoiceNumbers: null, ...over })).toEqual({ status: "invalid" });
    expect(fake.rpcCalls).toEqual([]);
  });
});

describe("claimBill, storeIntent, releaseClaim", () => {
  const claimed = {
    bill_id: LINE, due_pence: 79_000, customer_id: "cus_1", payment_method_id: "pm_1", card_brand: "visa", card_last4: "4242",
    payment_intent_id: null,
  };

  it("charging → what the charge needs", async () => {
    answer("bill_claim", { status: "charging", ...claimed });
    const r = await claimBill(admin, fake.client, { parentUserId: PARENT, kind: "charge" });
    expect(r).toEqual({
      status: "charging", billId: LINE, duePence: 79_000, customerId: "cus_1", paymentMethodId: "pm_1",
      card: { brand: "visa", last4: "4242" }, paymentIntentId: null,
    });
    expect(fake.rpcCalls[0]).toEqual({ fn: "bill_claim", args: { p_parent: PARENT, p_kind: "charge", p_actor: ADMIN } });
  });

  it("claimed (link) with no card and no customer", async () => {
    answer("bill_claim", { ...claimed, status: "claimed", customer_id: null, payment_method_id: null, card_brand: null, card_last4: null, payment_intent_id: "pi_1" });
    expect(await claimBill(admin, fake.client, { parentUserId: PARENT, kind: "link" })).toEqual({
      status: "claimed", billId: LINE, duePence: 79_000, customerId: null, paymentMethodId: null, card: null, paymentIntentId: "pi_1",
    });
  });

  it.each(["in_flight", "already", "no_card", "nothing_due", "not_approved", "invalid"])("claim maps %s", async (status) => {
    answer("bill_claim", { status });
    expect(await claimBill(admin, fake.client, { parentUserId: PARENT, kind: "charge" })).toEqual({ status });
  });

  it("claim refuses an unknown kind or a look-alike proof before any call", async () => {
    expect(await claimBill(admin, fake.client, { parentUserId: PARENT, kind: "refund" as "charge" })).toEqual({ status: "invalid" });
    expect(await claimBill(LOOK_ALIKE, fake.client, { parentUserId: PARENT, kind: "charge" })).toEqual({ status: "invalid" });
    expect(fake.rpcCalls).toEqual([]);
  });

  it("storeIntent: stored / conflict; the tax calculation and its expiry go together", async () => {
    answer("bill_store_intent", { status: "stored", payment_intent_id: "pi_1" });
    const expires = new Date("2027-05-01T00:00:00Z");
    expect(await storeIntent(fake.client, { parentUserId: PARENT, paymentIntentId: "pi_1", taxCalculationId: "taxcalc_1", taxExpiresAt: expires })).toEqual({
      status: "stored", paymentIntentId: "pi_1",
    });
    expect(fake.rpcCalls[0]).toEqual({
      fn: "bill_store_intent",
      args: { p_parent: PARENT, p_payment_intent: "pi_1", p_tax_calculation: "taxcalc_1", p_tax_expires_at: expires.toISOString() },
    });
    answer("bill_store_intent", { status: "conflict", payment_intent_id: "pi_0" });
    expect(await storeIntent(fake.client, { parentUserId: PARENT, paymentIntentId: "pi_1", taxCalculationId: null, taxExpiresAt: null })).toEqual({
      status: "conflict", paymentIntentId: "pi_0",
    });
    for (const bad of [
      { paymentIntentId: "ch_1", taxCalculationId: null, taxExpiresAt: null },
      { paymentIntentId: "pi_1", taxCalculationId: "taxcalc_1", taxExpiresAt: null },
      { paymentIntentId: "pi_1", taxCalculationId: null, taxExpiresAt: new Date(Number.NaN) },
    ]) {
      expect(await storeIntent(fake.client, { parentUserId: PARENT, ...bad })).toEqual({ status: "invalid" });
    }
    expect(fake.rpcCalls).toHaveLength(2);
  });

  it("releaseClaim", async () => {
    answer("bill_release_claim", { status: "released" });
    expect(await releaseClaim(admin, fake.client, PARENT)).toEqual({ status: "released" });
    expect(fake.rpcCalls[0]).toEqual({ fn: "bill_release_claim", args: { p_parent: PARENT, p_actor: ADMIN } });
    answer("bill_release_claim", { status: "not_charging" });
    expect(await releaseClaim(admin, fake.client, PARENT)).toEqual({ status: "not_charging" });
    expect(await releaseClaim(LOOK_ALIKE, fake.client, PARENT)).toEqual({ status: "invalid" });
  });
});

describe("recordResult", () => {
  it("paid → the family; the exact parameters", async () => {
    answer("bill_record_result", { status: "paid", parent_user_id: PARENT });
    expect(await recordResult(fake.client, { paymentIntentId: "pi_1", outcome: "succeeded", amountPence: 79_000, reason: null })).toEqual({
      status: "paid", parentUserId: PARENT,
    });
    expect(fake.rpcCalls[0]).toEqual({
      fn: "bill_record_result",
      args: { p_payment_intent: "pi_1", p_outcome: "succeeded", p_amount: 79_000, p_reason: null },
    });
  });

  it.each([
    [{ status: "failed", parent_user_id: PARENT }, { status: "failed", parentUserId: PARENT }],
    [{ status: "already" }, { status: "already" }],
    [{ status: "unknown_intent" }, { status: "unknown_intent" }],
    [{ status: "amount_mismatch", due_pence: 79_000 }, { status: "amount_mismatch" }],
    [{ status: "invalid" }, { status: "invalid" }],
  ])("maps %j", async (reply, expected) => {
    answer("bill_record_result", reply);
    expect(await recordResult(fake.client, { paymentIntentId: "pi_1", outcome: "failed", amountPence: 79_000, reason: "card_declined" })).toEqual(expected);
  });

  it.each([
    ["a failure with no reason", { outcome: "failed" as const, reason: null }],
    ["a success with a reason", { outcome: "succeeded" as const, reason: "card_declined" as const }],
    ["negative pence", { amountPence: -1 }],
    ["an empty id", { paymentIntentId: "" }],
  ])("refuses %s before any call", async (_label, over) => {
    const req = { paymentIntentId: "pi_1", outcome: "succeeded" as const, amountPence: 1, reason: null, ...over };
    expect(await recordResult(fake.client, req as Parameters<typeof recordResult>[1])).toEqual({ status: "invalid" });
    expect(fake.rpcCalls).toEqual([]);
  });
});

describe("linkSent, closeBill", () => {
  it("linkSent: the stored code and the count", async () => {
    answer("bill_link_sent", { status: "sent", code: CODE, count: 2 });
    expect(await linkSent(admin, fake.client, { parentUserId: PARENT, code: "B".repeat(43) })).toEqual({ status: "sent", code: CODE, count: 2 });
    expect(fake.rpcCalls[0]).toEqual({ fn: "bill_link_sent", args: { p_parent: PARENT, p_code: "B".repeat(43), p_actor: ADMIN } });
    for (const status of ["already", "not_approved", "nothing_due", "in_flight", "invalid"]) {
      answer("bill_link_sent", { status });
      expect(await linkSent(admin, fake.client, { parentUserId: PARENT, code: CODE })).toEqual({ status });
    }
    expect(await linkSent(admin, fake.client, { parentUserId: PARENT, code: "short" })).toEqual({ status: "invalid" });
  });

  it("closeBill", async () => {
    answer("bill_close", { status: "closed", owed_back_pence: 15_000 });
    expect(await closeBill(admin, fake.client, PARENT)).toEqual({ status: "closed", owedBackPence: 15_000 });
    expect(fake.rpcCalls[0]).toEqual({ fn: "bill_close", args: { p_parent: PARENT, p_actor: ADMIN } });
    for (const status of ["already", "not_approved", "not_zero", "invalid"]) {
      answer("bill_close", { status });
      expect(await closeBill(admin, fake.client, PARENT)).toEqual({ status });
    }
    expect(await closeBill(LOOK_ALIKE, fake.client, PARENT)).toEqual({ status: "invalid" });
  });
});
