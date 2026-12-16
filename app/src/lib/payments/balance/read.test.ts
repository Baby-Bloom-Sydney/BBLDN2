/**
 * The family's bill panel read (plan 07 row `read.ts`; brief §3, §5): the bill, its live lines, the check-ins, the
 * saved card's brand and last four, and the first week's invoice hours from 06
 * (`getPlacementWeekHours(proof, placement, londonWeekStart(start))`). An `InvoiceReadError` is a flag the panel turns
 * into "enter the hours", never a failed panel. Any other failed or malformed read fails the whole panel. The link
 * code and the PaymentIntent id never leave the server here.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { result: { userId: "a0700000-0000-4000-8000-000000000090", error: null as string | null } },
  weekHours: vi.fn(),
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate.result }));
vi.mock("@/lib/invoices", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/invoices")>()),
  getPlacementWeekHours: h.weekHours,
}));

import { proveAdmin, type AdminProof } from "@/lib/calls/admin-proof";
import { InvoiceReadError } from "@/lib/invoices";
import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { readBillPanel } from "./read";

const PARENT = "b0700000-0000-4000-8000-000000000211";
const BILL = "b0700000-0000-4000-8000-000000000011";
const PLACEMENT = "b0700000-0000-4000-8000-000000000411";
const NANNY = "b0700000-0000-4000-8000-000000000101";
const LINE_1 = "b0700000-0000-4000-8000-000000000601";
const LINE_2 = "b0700000-0000-4000-8000-000000000602";
const CHECKIN = "b0700000-0000-4000-8000-000000000701";
const ADMIN = "a0700000-0000-4000-8000-000000000090";
const CODE = "Ab0_-".repeat(8) + "xyz";

const subscription = (over: Record<string, unknown> = {}) => ({
  id: BILL, family_type: "dfy", placement_id: PLACEMENT, payment_due_at: "2027-02-15T09:00:00+00:00",
  deposit_pence: 15_000, deposit_paid_at: "2027-01-10T10:00:00+00:00", deposit_refunded_at: null,
  bill_fee_pence: 150_000, bill_flat_hourly_pence: 2_000, bill_max_hours: 37.5, bill_estimate_sent_at: "2027-02-01T10:00:00+00:00",
  bill_approved_at: null, bill_confirmed_placement_id: null, bill_due_pence: null, bill_owed_back_pence: null,
  bill_charge_state: null, bill_failure_reason: null, bill_link_sent_at: null, bill_link_send_count: 0, bill_closed_at: null,
  bill_paid_at: null, balance_pence: null, bill_link_code: CODE, bill_stripe_payment_intent_id: "pi_secret_1",
  ...over,
});

const firstWeekLine = {
  id: LINE_1, kind: "first_week", placement_id: PLACEMENT, nanny_id: NANNY, hours: null, hours_source: null, invoice_hours: null,
  invoice_numbers: null, edit_reason: null, amount_pence: null, note: null, created_at: "2027-02-01T10:00:00+00:00",
};
const goodwillLine = {
  id: LINE_2, kind: "goodwill", placement_id: null, nanny_id: null, hours: null, hours_source: null, invoice_hours: null,
  invoice_numbers: null, edit_reason: null, amount_pence: 30_000, note: "Left early", created_at: "2027-02-03T10:00:00+00:00",
};
const checkin = { id: CHECKIN, placement_id: PLACEMENT, side: "family", note: "Happy", recorded_at: "2027-02-15T10:00:00+00:00" };

let proof: AdminProof;
let fake: FakeAdmin;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  log.mockClear();
  h.weekHours.mockReset();
  const p = await proveAdmin();
  if (!p) throw new Error("no admin proof");
  proof = p;
  fake = fakeAdmin({
    parent_subscriptions: subscription(),
    bill_lines: [firstWeekLine, goodwillLine],
    bill_checkins: [checkin],
    family_saved_cards: { brand: "visa", last4: "4242" },
    nanny_placements: { id: PLACEMENT, start_date: "2027-02-10" },
  });
});

const selects = (table: string) => fake.ops.filter((o) => o.table === table && o.kind === "select");

describe("readBillPanel — refusals before any read", () => {
  it.each([
    ["a look-alike proof", Object.freeze({ kind: "admin_proof", userId: ADMIN }) as unknown as AdminProof, PARENT],
    ["a bad id", null, "nope"],
  ])("%s → invalid", async (_label, p, parent) => {
    expect(await readBillPanel(p ?? proof, fake.client, parent)).toEqual({ ok: false, status: "invalid" });
    expect(fake.ops).toEqual([]);
    expect(h.weekHours).not.toHaveBeenCalled();
  });
});

describe("readBillPanel — the panel", () => {
  it("reads the bill, its live lines, the check-ins, the card and the first week's invoice hours", async () => {
    h.weekHours.mockResolvedValue({ hours: 28, invoiceId: "inv1", number: "INV-0001", invoices: [{ invoiceId: "inv1", number: "INV-0001", nannyName: "Sophie", hours: 28 }] });
    const r = await readBillPanel(proof, fake.client, PARENT);
    expect(r.ok).toBe(true);
    if (!r.ok || r.value === null) throw new Error("no panel");
    const v = r.value;
    expect(v.parentUserId).toBe(PARENT);
    expect(v.isDfy).toBe(true);
    expect(v.currentPlacementId).toBe(PLACEMENT);
    expect(v.paymentDueAt).toBe("2027-02-15T09:00:00.000Z");
    expect(v.deposit).toEqual({ depositPence: 15_000, depositPaid: true, depositRefunded: false });
    expect(v.bill).toMatchObject({
      id: BILL, terms: { feePence: 150_000, flatHourlyPence: 2_000, maxHours: 37.5 }, estimateSentAt: "2027-02-01T10:00:00.000Z",
      approvedAt: null, duePence: null, chargeState: null, linkSendCount: 0, paidAt: null,
    });
    expect(v.lines.map((l) => [l.id, l.kind])).toEqual([[LINE_1, "first_week"], [LINE_2, "goodwill"]]);
    expect(v.lines[1]).toMatchObject({ amountPence: 30_000, note: "Left early" });
    expect(v.checkins).toEqual([{ id: CHECKIN, placementId: PLACEMENT, side: "family", note: "Happy", recordedAt: "2027-02-15T10:00:00.000Z" }]);
    expect(v.card).toEqual({ brand: "visa", last4: "4242" });
    expect(v.firstWeek).toEqual({
      placementId: PLACEMENT, startDate: "2027-02-10", weekStart: "2027-02-08",
      invoice: { status: "found", hours: 28, numbers: ["INV-0001"] },
    });
    expect(h.weekHours).toHaveBeenCalledWith(proof, PLACEMENT, "2027-02-08");
    expect(Object.isFrozen(v)).toBe(true);
  });

  it("filters: her row; her bill's live lines and check-ins; the first week's placement", async () => {
    h.weekHours.mockResolvedValue(null);
    await readBillPanel(proof, fake.client, PARENT);
    expect(selects("parent_subscriptions")[0].filters).toContainEqual(["eq", "parent_user_id", PARENT]);
    expect(selects("family_saved_cards")[0].filters).toContainEqual(["eq", "parent_user_id", PARENT]);
    expect(selects("bill_lines")[0].filters).toEqual(expect.arrayContaining([["eq", "parent_subscription_id", BILL], ["is", "removed_at", null]]));
    expect(selects("bill_checkins")[0].filters).toContainEqual(["eq", "parent_subscription_id", BILL]);
    expect(selects("nanny_placements")[0].filters).toContainEqual(["eq", "id", PLACEMENT]);
  });

  it("never carries the link code or the PaymentIntent id", async () => {
    h.weekHours.mockResolvedValue(null);
    const r = await readBillPanel(proof, fake.client, PARENT);
    expect(JSON.stringify(r)).not.toContain(CODE);
    expect(JSON.stringify(r)).not.toContain("pi_secret_1");
  });

  it("an approved, failed bill: the frozen amounts, the state and the reason; numeric hours as text", async () => {
    fake.reads.parent_subscriptions = subscription({
      bill_approved_at: "2027-02-16T10:00:00+00:00", bill_confirmed_placement_id: PLACEMENT, bill_due_pence: 79_000, bill_owed_back_pence: 0,
      bill_charge_state: "failed", bill_failure_reason: "authentication_required", bill_max_hours: "37.5", bill_link_send_count: 1,
      bill_link_sent_at: "2027-02-16T11:00:00+00:00",
    });
    fake.reads.bill_lines = [{ ...firstWeekLine, hours: "27.75", hours_source: "edited", invoice_hours: 28, invoice_numbers: ["INV-0001"], edit_reason: "Missed Friday", amount_pence: 55_500 }];
    h.weekHours.mockResolvedValue(null);
    const r = await readBillPanel(proof, fake.client, PARENT);
    if (!r.ok || r.value === null) throw new Error("no panel");
    expect(r.value.bill).toMatchObject({
      approvedAt: "2027-02-16T10:00:00.000Z", confirmedPlacementId: PLACEMENT, duePence: 79_000, owedBackPence: 0,
      chargeState: "failed", failureReason: "authentication_required", linkSendCount: 1, terms: { maxHours: 37.5 },
    });
    expect(r.value.lines[0]).toMatchObject({ hours: 27.75, hoursSource: "edited", invoiceHours: 28, invoiceNumbers: ["INV-0001"], editReason: "Missed Friday", amountPence: 55_500 });
  });

  it("no bill yet (no terms copied): bill null; no first-week line → no invoice read", async () => {
    fake.reads.parent_subscriptions = subscription({ bill_fee_pence: null, bill_flat_hourly_pence: null, bill_max_hours: null, bill_estimate_sent_at: null });
    fake.reads.bill_lines = [];
    fake.reads.bill_checkins = [];
    fake.reads.family_saved_cards = null;
    const r = await readBillPanel(proof, fake.client, PARENT);
    if (!r.ok || r.value === null) throw new Error("no panel");
    expect(r.value.bill).toBeNull();
    expect(r.value.lines).toEqual([]);
    expect(r.value.card).toBeNull();
    expect(r.value.firstWeek).toBeNull();
    expect(h.weekHours).not.toHaveBeenCalled();
    expect(selects("nanny_placements")).toHaveLength(0);
  });

  it("no family row → null", async () => {
    fake.reads.parent_subscriptions = null;
    expect(await readBillPanel(proof, fake.client, PARENT)).toEqual({ ok: true, value: null });
    expect(selects("bill_lines")).toHaveLength(0);
  });

  it("deposit: unpaid → no credit state; refunded → refunded", async () => {
    h.weekHours.mockResolvedValue(null);
    fake.reads.parent_subscriptions = subscription({ deposit_pence: null, deposit_paid_at: null });
    let r = await readBillPanel(proof, fake.client, PARENT);
    expect(r.ok && r.value?.deposit).toEqual({ depositPence: null, depositPaid: false, depositRefunded: false });
    fake.reads.parent_subscriptions = subscription({ deposit_refunded_at: "2027-01-20T10:00:00+00:00" });
    r = await readBillPanel(proof, fake.client, PARENT);
    expect(r.ok && r.value?.deposit).toEqual({ depositPence: 15_000, depositPaid: true, depositRefunded: true });
  });
});

describe("readBillPanel — the first week's invoice", () => {
  it("06 off or no invoice yet → none", async () => {
    h.weekHours.mockResolvedValue(null);
    const r = await readBillPanel(proof, fake.client, PARENT);
    expect(r.ok && r.value?.firstWeek?.invoice).toEqual({ status: "none" });
  });

  it("InvoiceReadError → read_failed; the panel still reads", async () => {
    h.weekHours.mockRejectedValue(new InvoiceReadError("placement week hours"));
    const r = await readBillPanel(proof, fake.client, PARENT);
    expect(r.ok).toBe(true);
    expect(r.ok && r.value?.firstWeek?.invoice).toEqual({ status: "read_failed" });
  });

  it("any other throw fails the panel, logged by name", async () => {
    h.weekHours.mockRejectedValue(new TypeError("weekStart must be a London Monday"));
    expect(await readBillPanel(proof, fake.client, PARENT)).toEqual({ ok: false, status: "error" });
    expect(JSON.stringify(log.mock.calls)).toContain("TypeError");
  });

  it("the first week's placement can't be read → error", async () => {
    fake.reads.nanny_placements = null;
    expect(await readBillPanel(proof, fake.client, PARENT)).toEqual({ ok: false, status: "error" });
    expect(h.weekHours).not.toHaveBeenCalled();
  });
});

describe("readBillPanel — a failed or malformed read fails the panel", () => {
  it.each([
    ["the bill's lines", "bill_lines"],
    ["the check-ins", "bill_checkins"],
    ["the card", "family_saved_cards"],
    ["the family row", "parent_subscriptions"],
    ["the placement", "nanny_placements"],
  ])("%s can't be read", async (_label, table) => {
    fake.readErrors[table] = { message: "Olivia timeout", code: "57014" };
    h.weekHours.mockResolvedValue(null);
    expect(await readBillPanel(proof, fake.client, PARENT)).toEqual({ ok: false, status: "error" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("Olivia");
  });

  it.each([
    ["a due amount that isn't pence", { parent_subscriptions: subscription({ bill_due_pence: 1.5 }) }],
    ["an unknown charge state", { parent_subscriptions: subscription({ bill_charge_state: "refunding" }) }],
    ["a line of an unknown kind", { bill_lines: [{ ...firstWeekLine, kind: "bonus" }] }],
    ["a check-in of an unknown side", { bill_checkins: [{ ...checkin, side: "maybe" }] }],
    ["a card with a long number", { family_saved_cards: { brand: "visa", last4: "4242424242424242" } }],
    ["a bad start date", { nanny_placements: { id: PLACEMENT, start_date: "10/02/2027" } }],
  ])("%s", async (_label, reads) => {
    Object.assign(fake.reads, reads);
    h.weekHours.mockResolvedValue(null);
    expect(await readBillPanel(proof, fake.client, PARENT)).toEqual({ ok: false, status: "error" });
  });
});
