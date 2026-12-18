/**
 * `readFamilyPanel` (plan 08 row `read-panel.ts`, R4–R11, R13; brief 08 §0.3–§0.10): Olivia's money, the guarantee
 * month, the confirmed nanny, app access, the current nanny's latest invoice (06) and her money-back row. Each part
 * is read ok or failed on its own; the Stripe links are built on the server.
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: { result: { userId: "a0800000-0000-4000-8000-000000000090", error: null as string | null } },
  access: vi.fn(),
  invoices: vi.fn(),
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => h.gate.result }));
vi.mock("@/lib/payments/access-gate", () => ({ requireFamilyAccess: h.access }));
vi.mock("@/lib/invoices", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/invoices")>()),
  listFamilyInvoices: h.invoices,
}));

import { proveAdmin, type AdminProof } from "@/lib/calls/admin-proof";
import { InvoiceReadError } from "@/lib/invoices";
import { fakeAdmin, type FakeAdmin, type Op } from "@/lib/payments/fake-admin.test-util";
import { readFamilyPanel } from "./read-panel";

const OLIVIA = "b0800000-0000-4000-8000-000000000211";
const SOPHIE_PLACEMENT = "b0800000-0000-4000-8000-000000000411";
const MIA_PLACEMENT = "b0800000-0000-4000-8000-000000000412";
const SOPHIE = "b0800000-0000-4000-8000-000000000101";
const MIA = "b0800000-0000-4000-8000-000000000102";
const SOPHIE_USER = "b0800000-0000-4000-8000-000000000301";
const MIA_USER = "b0800000-0000-4000-8000-000000000302";
const G2_ROW = "b0800000-0000-4000-8000-000000000901";
const DEP_PI = "pi_DepositOlivia1";
const BILL_PI = "pi_BalanceOlivia1";
const NOW = Date.parse("2027-03-01T12:00:00Z");

const subscription = (over: Record<string, unknown> = {}) => ({
  parent_user_id: OLIVIA, family_type: "dfy", deposit_pence: 15_000, deposit_paid_at: "2027-02-03T10:00:00+00:00",
  deposit_refunded_at: null, deposit_method: "card", deposit_stripe_payment_intent_id: DEP_PI, balance_pence: 79_000,
  bill_paid_at: "2027-02-15T12:00:00+00:00", bill_charge_state: "paid", bill_stripe_payment_intent_id: BILL_PI,
  bill_approved_at: "2027-02-15T11:00:00+00:00", bill_confirmed_placement_id: SOPHIE_PLACEMENT, bill_owed_back_pence: 0,
  placement_id: SOPHIE_PLACEMENT, satisfaction_window_ends_at: "2027-03-10T00:00:00+00:00",
  ...over,
});
const placements = [
  { id: SOPHIE_PLACEMENT, nanny_id: SOPHIE, start_date: "2027-02-08", hired_at: "2027-02-01T09:00:00+00:00" },
  { id: MIA_PLACEMENT, nanny_id: MIA, start_date: null, hired_at: "2027-03-15T09:00:00+00:00" },
];
const invoice = (over: Record<string, unknown> = {}) => ({
  invoiceId: "inv-1", number: "BB-SophieTaylor-270222-0003", nannyId: SOPHIE, nannyName: "Sophie Taylor", kind: "regular_week",
  periodStart: "2027-02-24", periodEnd: "2027-02-26", hours: 30, status: "sent", sentAt: "2027-02-27T10:00:00.000Z",
  ...over,
});

const inChunk = (op: Op): unknown[] => (op.filters.find((f) => f[0] === "in")?.[2] as unknown[]) ?? [];
const rowsIn = (key: string, rows: Array<Record<string, unknown>>) => (op: Op) => rows.filter((r) => inChunk(op).includes(r[key]));

let proof: AdminProof;
let fake: FakeAdmin;
beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("STRIPE_MODE", "test");
  proof = (await proveAdmin())!;
  h.access.mockReset().mockResolvedValue({ hasAccess: true, reason: "ok" });
  h.invoices.mockReset().mockResolvedValue([
    invoice({ invoiceId: "inv-0", periodStart: "2027-02-15", sentAt: "2027-02-20T10:00:00.000Z" }),
    invoice(),
    invoice({ invoiceId: "inv-c", periodStart: "2027-03-01", status: "cancelled", sentAt: "2027-03-01T08:00:00.000Z" }),
    invoice({ invoiceId: "inv-m", nannyId: MIA, nannyName: "Mia Jones", periodStart: "2027-03-01", sentAt: "2027-03-01T09:00:00.000Z" }),
  ].sort((a, b) => b.sentAt.localeCompare(a.sentAt)));
  fake = fakeAdmin({
    parent_subscriptions: rowsIn("parent_user_id", [subscription()]),
    refund_requests: () => [],
    nanny_placements: rowsIn("id", placements),
    nannies: rowsIn("id", [{ id: SOPHIE, user_id: SOPHIE_USER }, { id: MIA, user_id: MIA_USER }]),
    user_profiles: rowsIn("user_id", [
      { user_id: SOPHIE_USER, first_name: "Sophie", last_name: "Taylor" },
      { user_id: MIA_USER, first_name: "Mia", last_name: "Jones" },
    ]),
    guarantee_events: null,
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("readFamilyPanel — Olivia", () => {
  it("throws a TypeError without a real admin proof or a user id, before any read", async () => {
    const lookAlike = Object.freeze({ kind: "admin_proof", userId: h.gate.result.userId }) as unknown as AdminProof;
    await expect(readFamilyPanel(lookAlike, fake.client, OLIVIA)).rejects.toThrow(TypeError);
    await expect(readFamilyPanel(proof, fake.client, "x")).rejects.toThrow(TypeError);
    expect(fake.ops).toHaveLength(0);
    expect(h.access).not.toHaveBeenCalled();
  });

  it("shows the money, the month from Sophie's first day, the confirmed nanny, access and her latest invoice", async () => {
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.parentUserId).toBe(OLIVIA);
    expect(panel.money.ok && panel.money.value.feeActuallyPaidPence).toBe(94_000);
    expect(panel.month).toEqual({ ok: true, value: { status: "open", startAt: "2027-02-08T00:00:00.000Z", endsAt: "2027-03-10T00:00:00.000Z" } });
    expect(panel.confirmed).toEqual({ ok: true, value: { nannyName: "Sophie Taylor", approvedAt: "2027-02-15T11:00:00.000Z" } });
    expect(panel.access).toEqual({ ok: true, value: true });
    expect(panel.evidence).toEqual({ ok: true, value: { nannyName: "Sophie Taylor", latest: { weekStart: "2027-02-22", hours: 30 } } });
    expect(panel.moneyBack).toEqual({ ok: true, value: null });
    expect(h.access).toHaveBeenCalledWith(OLIVIA);
    expect(h.invoices).toHaveBeenCalledWith(proof, OLIVIA);
  });

  it("builds both Stripe links on the server, under /test/ in test mode", async () => {
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.links).toEqual({
      mode: "test",
      deposit: `https://dashboard.stripe.com/test/payments/${DEP_PI}`,
      balance: `https://dashboard.stripe.com/test/payments/${BILL_PI}`,
    });
  });

  it("no links with the mode unset; no deposit link for a bank-transfer deposit", async () => {
    vi.stubEnv("STRIPE_MODE", "");
    expect((await readFamilyPanel(proof, fake.client, OLIVIA, NOW)).links).toEqual({ mode: null, deposit: null, balance: null });
    vi.stubEnv("STRIPE_MODE", "live");
    fake.reads.parent_subscriptions = rowsIn("parent_user_id", [subscription({ deposit_method: "bank_transfer", deposit_stripe_payment_intent_id: "pi_Odd1" })]);
    expect((await readFamilyPanel(proof, fake.client, OLIVIA, NOW)).links).toEqual({
      mode: "live", deposit: null, balance: `https://dashboard.stripe.com/payments/${BILL_PI}`,
    });
  });

  it("her money-back row, with what Stripe refunded since it was recorded", async () => {
    fake.reads.guarantee_events = { id: G2_ROW, paid_out_pence: 94_000, recorded_at: "2027-03-01T09:00:00+00:00" };
    fake.reads.refund_requests = () => [{
      parent_user_id: OLIVIA, approved_amount_aud_cents: 15_000, refund_processed_at: "2027-03-01T10:00:00+00:00",
      calculation_breakdown: { payment_intent_id: DEP_PI },
    }];
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.moneyBack).toEqual({
      ok: true,
      value: {
        id: G2_ROW, amountPence: 94_000, recordedAt: "2027-03-01T09:00:00.000Z",
        refund: { refundedPence: 15_000, stillToRefundPence: 79_000, latestAt: "2027-03-01T10:00:00.000Z", sources: ["stripe"] },
      },
    });
    const g2 = fake.ops.find((o) => o.table === "guarantee_events")!;
    expect(g2.filters).toContainEqual(["eq", "parent_user_id", OLIVIA]);
    expect(g2.filters).toContainEqual(["eq", "promise", "G2"]);
  });

  it("writes nothing", async () => {
    await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(fake.ops.every((o) => o.kind === "select")).toBe(true);
    expect(fake.rpcCalls).toHaveLength(0);
  });
});

describe("the month and the nannies", () => {
  it("a later nanny: the month follows the current placement (her hire time when no start date)", async () => {
    fake.reads.parent_subscriptions = rowsIn("parent_user_id", [subscription({ placement_id: MIA_PLACEMENT, satisfaction_window_ends_at: "2027-04-14T09:00:00+00:00" })]);
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.month).toEqual({ ok: true, value: { status: "open", startAt: "2027-03-15T09:00:00.000Z", endsAt: "2027-04-14T09:00:00.000Z" } });
    expect(panel.confirmed.ok && panel.confirmed.value?.nannyName).toBe("Sophie Taylor");
    expect(panel.evidence).toEqual({ ok: true, value: { nannyName: "Mia Jones", latest: { weekStart: "2027-03-01", hours: 30 } } });
  });

  it("the month closed after its end", async () => {
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, Date.parse("2027-03-11T00:00:00Z"));
    expect(panel.month.ok && panel.month.value.status).toBe("closed");
  });

  it("deposit only, no placement: month not started, no nanny confirmed, no evidence, no placement read", async () => {
    fake.reads.parent_subscriptions = rowsIn("parent_user_id", [subscription({
      balance_pence: null, bill_paid_at: null, bill_charge_state: null, bill_stripe_payment_intent_id: null, bill_approved_at: null,
      bill_confirmed_placement_id: null, placement_id: null, satisfaction_window_ends_at: null,
    })]);
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.month).toEqual({ ok: true, value: { status: "not_started" } });
    expect(panel.confirmed).toEqual({ ok: true, value: null });
    expect(panel.evidence).toEqual({ ok: true, value: null });
    expect(fake.ops.some((o) => o.table === "nanny_placements")).toBe(false);
  });

  it("the current nanny with no live invoice: latest null", async () => {
    h.invoices.mockResolvedValue([invoice({ status: "cancelled" })]);
    expect((await readFamilyPanel(proof, fake.client, OLIVIA, NOW)).evidence).toEqual({ ok: true, value: { nannyName: "Sophie Taylor", latest: null } });
    h.invoices.mockResolvedValue([]);
    expect((await readFamilyPanel(proof, fake.client, OLIVIA, NOW)).evidence).toEqual({ ok: true, value: { nannyName: "Sophie Taylor", latest: null } });
  });

  it("a nanny with no name shows —", async () => {
    fake.reads.user_profiles = () => [];
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.confirmed.ok && panel.confirmed.value?.nannyName).toBe("—");
  });
});

describe("each part fails on its own", () => {
  it("money failed: money, month, confirmed and evidence failed, no links; access and money back still read", async () => {
    fake.readErrors.refund_requests = { message: "boom", code: "XX000" };
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.money).toEqual({ ok: false });
    expect(panel.month).toEqual({ ok: false });
    expect(panel.confirmed).toEqual({ ok: false });
    expect(panel.evidence).toEqual({ ok: false });
    expect(panel.links).toEqual({ mode: "test", deposit: null, balance: null });
    expect(panel.access).toEqual({ ok: true, value: true });
    expect(panel.moneyBack).toEqual({ ok: true, value: null });
  });

  it("the invoices fail alone (06's read error or any throw)", async () => {
    h.invoices.mockRejectedValue(new InvoiceReadError("family invoices"));
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.evidence).toEqual({ ok: false });
    expect(panel.money.ok && panel.month.ok && panel.confirmed.ok && panel.access.ok).toBe(true);
    h.invoices.mockRejectedValue(new Error("other"));
    expect((await readFamilyPanel(proof, fake.client, OLIVIA, NOW)).evidence).toEqual({ ok: false });
  });

  it("access fails alone when its check throws", async () => {
    h.access.mockRejectedValue(new Error("down"));
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.access).toEqual({ ok: false });
    expect(panel.money.ok).toBe(true);
  });

  it("access off is read as off", async () => {
    h.access.mockResolvedValue({ hasAccess: false, reason: "access_off_by_admin" });
    expect((await readFamilyPanel(proof, fake.client, OLIVIA, NOW)).access).toEqual({ ok: true, value: false });
  });

  it("a placement read that fails or misses a row fails the month, the confirmed nanny and the evidence", async () => {
    fake.readErrors.nanny_placements = { message: "x", code: "XX000" };
    let panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect([panel.month, panel.confirmed, panel.evidence]).toEqual([{ ok: false }, { ok: false }, { ok: false }]);
    expect(panel.money.ok).toBe(true);
    fake.readErrors.nanny_placements = undefined;
    fake.reads.nanny_placements = () => [];
    panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect([panel.month, panel.confirmed, panel.evidence]).toEqual([{ ok: false }, { ok: false }, { ok: false }]);
    fake.reads.nanny_placements = () => {
      throw new Error("socket");
    };
    panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect([panel.month, panel.confirmed, panel.evidence]).toEqual([{ ok: false }, { ok: false }, { ok: false }]);
    expect(panel.money.ok && panel.access.ok).toBe(true);
  });

  it("a names read that fails fails the confirmed nanny and the evidence, not the month", async () => {
    fake.readErrors.nannies = { message: "x", code: "XX000" };
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.month.ok).toBe(true);
    expect([panel.confirmed, panel.evidence]).toEqual([{ ok: false }, { ok: false }]);
  });

  it("a money-back read that fails or doesn't fit fails that part only", async () => {
    fake.readErrors.guarantee_events = { message: "x", code: "XX000" };
    expect((await readFamilyPanel(proof, fake.client, OLIVIA, NOW)).moneyBack).toEqual({ ok: false });
    fake.readErrors.guarantee_events = undefined;
    fake.reads.guarantee_events = { id: G2_ROW, paid_out_pence: -1, recorded_at: "2027-03-01T09:00:00+00:00" };
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.moneyBack).toEqual({ ok: false });
    expect(panel.money.ok).toBe(true);
  });

  it("money back read while money failed: the row, no refund figure", async () => {
    fake.readErrors.parent_subscriptions = { message: "x", code: "XX000" };
    fake.reads.guarantee_events = { id: G2_ROW, paid_out_pence: 94_000, recorded_at: "2027-03-01T09:00:00+00:00" };
    expect((await readFamilyPanel(proof, fake.client, OLIVIA, NOW)).moneyBack).toEqual({
      ok: true, value: { id: G2_ROW, amountPence: 94_000, recordedAt: "2027-03-01T09:00:00.000Z", refund: null },
    });
  });

  it("a family with no plan row: the month not started, nothing confirmed, access read", async () => {
    fake.reads.parent_subscriptions = () => [];
    const panel = await readFamilyPanel(proof, fake.client, OLIVIA, NOW);
    expect(panel.money.ok && panel.money.value.hasPlan).toBe(false);
    expect(panel.month).toEqual({ ok: true, value: { status: "not_started" } });
    expect(panel.confirmed).toEqual({ ok: true, value: null });
    expect(panel.evidence).toEqual({ ok: true, value: null });
  });
});
