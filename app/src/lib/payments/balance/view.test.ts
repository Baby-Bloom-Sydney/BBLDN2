/**
 * The dossier's one read for the Bill panel (plan 07 rows B9, + B14): the Stripe check first (handoff 1), then
 * `readBillPanel`, then what the panel shows beside it — the nannies' names (the first-week line's, each goodwill
 * line's, the confirmed placement's) and the estimate's hours from the first-week placement's position (brief §3).
 * Any read that fails or doesn't fit fails the whole view (03's rule: never a wrong state).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ readBillPanel: vi.fn(), reconcileBill: vi.fn() }));
vi.mock("./read", () => ({ readBillPanel: m.readBillPanel }));
vi.mock("./reconcile", () => ({ reconcileBill: m.reconcileBill }));

import type { AdminProof } from "@/lib/calls/admin-proof";
import { fakeAdmin, type FakeAdmin, type Op } from "@/lib/payments/fake-admin.test-util";
import type { BillPanel } from "./read";
import { currentTerms } from "./terms";
import { readBillView } from "./view";

const PARENT = "b0700000-0000-4000-8000-000000000011";
const PROOF = { kind: "admin_proof", userId: "a0700000-0000-4000-8000-000000000090" } as unknown as AdminProof;
const NOW = new Date("2027-02-15T12:00:00.000Z");
const P1 = "c0700000-0000-4000-8000-000000000411";
const P2 = "c0700000-0000-4000-8000-000000000412";
const SOPHIE = "e0700000-0000-4000-8000-000000000101";
const MIA = "e0700000-0000-4000-8000-000000000102";
const SOPHIE_USER = "e1700000-0000-4000-8000-000000000101";
const MIA_USER = "e1700000-0000-4000-8000-000000000102";
const POSITION = "f1700000-0000-4000-8000-000000000001";

// The first-week line carries no nanny id (07a's SQL writes only its placement); the nanny comes from the placement.
const line = (over: Record<string, unknown>) => ({
  id: "d0700000-0000-4000-8000-000000000001", kind: "first_week", placementId: P1, nannyId: null, hours: null, hoursSource: null,
  invoiceHours: null, invoiceNumbers: null, editReason: null, amountPence: null, note: null, createdAt: "2027-02-01T10:00:00.000Z", ...over,
});
const bill = (over: Record<string, unknown> = {}) => ({
  id: "f0700000-0000-4000-8000-000000000001", terms: currentTerms(), estimateSentAt: null, approvedAt: null, confirmedPlacementId: null,
  duePence: null, owedBackPence: null, chargeState: null, failureReason: null, linkSentAt: null, linkSendCount: 0, paidAt: null,
  paidPence: null, closedAt: null, ...over,
});
const panel = (over: Partial<BillPanel> = {}): BillPanel => ({
  parentUserId: PARENT, isDfy: true, currentPlacementId: P1, paymentDueAt: "2027-02-15T00:00:00.000Z",
  deposit: { depositPence: 15_000, depositPaid: true, depositRefunded: false }, bill: bill() as never,
  lines: [line({}) as never], checkins: [], card: null, firstWeek: null, ...over,
});

const placements = (op: Op) => {
  const ids = (op.filters.find((f) => f[0] === "in")?.[2] ?? []) as string[];
  return [
    { id: P1, nanny_id: SOPHIE, position_id: POSITION },
    { id: P2, nanny_id: MIA, position_id: null },
  ].filter((p) => ids.includes(p.id));
};

let fake: FakeAdmin;
beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.reconcileBill.mockResolvedValue("none");
  m.readBillPanel.mockResolvedValue({ ok: true, value: panel() });
  fake = fakeAdmin({
    nanny_placements: placements,
    nannies: [{ id: SOPHIE, user_id: SOPHIE_USER }, { id: MIA, user_id: MIA_USER }],
    user_profiles: [{ user_id: SOPHIE_USER, first_name: "Sophie", last_name: "Taylor" }, { user_id: MIA_USER, first_name: "Mia", last_name: null }],
    nanny_positions: { hours_per_week: 25 },
  });
});

describe("readBillView", () => {
  it("checks with Stripe before the panel is read", async () => {
    await readBillView(PROOF, fake.client, PARENT, NOW);
    expect(m.reconcileBill).toHaveBeenCalledWith(PROOF, fake.client, PARENT, NOW);
    expect(m.readBillPanel).toHaveBeenCalledWith(PROOF, fake.client, PARENT);
    expect(m.reconcileBill.mock.invocationCallOrder[0]).toBeLessThan(m.readBillPanel.mock.invocationCallOrder[0]);
  });

  it("the first-week nanny's names and the estimate's hours from her position, capped by the bill's terms", async () => {
    const got = await readBillView(PROOF, fake.client, PARENT, NOW);
    expect(got).toEqual({
      status: "ok",
      view: {
        panel: panel(), nannies: { [SOPHIE]: { first: "Sophie", full: "Sophie Taylor" } }, firstWeekNannyId: SOPHIE, confirmedNannyId: null,
        estimateHours: 25, check: "none",
      },
    });
  });

  it("40+ hours on the position → the estimate is capped at 37.5", async () => {
    fake.reads.nanny_positions = { hours_per_week: 45 };
    const got = await readBillView(PROOF, fake.client, PARENT, NOW);
    expect(got.status === "ok" && got.view.estimateHours).toBe(37.5);
  });

  it("no hours on the position → no estimate", async () => {
    fake.reads.nanny_positions = { hours_per_week: null };
    const got = await readBillView(PROOF, fake.client, PARENT, NOW);
    expect(got.status === "ok" && got.view.estimateHours).toBeNull();
  });

  it("the confirmed placement's nanny, and a goodwill line's nanny, are named too", async () => {
    m.readBillPanel.mockResolvedValue({
      ok: true,
      value: panel({
        bill: bill({ approvedAt: "2027-02-15T10:00:00.000Z", confirmedPlacementId: P2 }) as never,
        lines: [line({}) as never, line({ id: "d0700000-0000-4000-8000-000000000002", kind: "goodwill", placementId: null, nannyId: MIA, amountPence: 30_000, note: "x" }) as never],
      }),
    });
    const got = await readBillView(PROOF, fake.client, PARENT, NOW);
    expect(got.status === "ok" && got.view.nannies).toEqual({ [SOPHIE]: { first: "Sophie", full: "Sophie Taylor" }, [MIA]: { first: "Mia", full: "Mia" } });
    expect(got.status === "ok" && got.view.confirmedNannyId).toBe(MIA);
    expect(got.status === "ok" && got.view.firstWeekNannyId).toBe(SOPHIE);
  });

  it("the Stripe check's answer rides along", async () => {
    m.reconcileBill.mockResolvedValue("paid");
    const got = await readBillView(PROOF, fake.client, PARENT, NOW);
    expect(got.status === "ok" && got.view.check).toBe("paid");
  });

  it("no bill lines and no confirmed placement → no name or position reads", async () => {
    m.readBillPanel.mockResolvedValue({ ok: true, value: panel({ bill: null, lines: [] }) });
    const got = await readBillView(PROOF, fake.client, PARENT, NOW);
    expect(got.status === "ok" && got.view.nannies).toEqual({});
    expect(fake.ops).toHaveLength(0);
  });

  it("no family row → none", async () => {
    m.readBillPanel.mockResolvedValue({ ok: true, value: null });
    expect(await readBillView(PROOF, fake.client, PARENT, NOW)).toEqual({ status: "none" });
  });

  it.each([
    ["the panel read fails", () => m.readBillPanel.mockResolvedValue({ ok: false, status: "error" })],
    ["the placements read fails", () => { fake.readErrors.nanny_placements = { message: "down" }; }],
    ["the nannies read fails", () => { fake.readErrors.nannies = { message: "down" }; }],
    ["a profile is missing", () => { fake.reads.user_profiles = []; }],
    ["the position read fails", () => { fake.readErrors.nanny_positions = { message: "down" }; }],
  ])("%s → error (never a short panel)", async (_label, arrange) => {
    arrange();
    expect(await readBillView(PROOF, fake.client, PARENT, NOW)).toEqual({ status: "error" });
  });
});
