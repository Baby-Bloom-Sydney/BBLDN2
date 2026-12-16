/**
 * The approve flow (plan 07 row B1 "Approve reads 06's hours on the server, calls `bill_approve`, then sends the bill
 * email"; ledger + B22; brief §0.7–0.8, check 9). 06's hours come from the server's own read, never the client; the
 * bill email goes only once the approval is recorded, and only when its lines add up to the approved amounts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ readBillPanel: vi.fn(), approveBill: vi.fn(), readBillView: vi.fn(), sendBillEmail: vi.fn() }));
vi.mock("./read", () => ({ readBillPanel: m.readBillPanel }));
vi.mock("./store", () => ({ approveBill: m.approveBill }));
vi.mock("./view", () => ({ readBillView: m.readBillView }));
vi.mock("./mail", () => ({ sendBillEmail: m.sendBillEmail }));

import type { AdminProof } from "@/lib/calls/admin-proof";
import type { AdminClient } from "@/lib/cohorts/db";
import { approveAndSend } from "./approve";
import type { BillPanel } from "./read";
import { currentTerms } from "./terms";
import type { BillView } from "./view";

const PARENT = "b0700000-0000-4000-8000-000000000021";
const PROOF = { kind: "admin_proof", userId: "a0700000-0000-4000-8000-000000000090" } as unknown as AdminProof;
const ADMIN = { tag: "admin" } as unknown as AdminClient;
const NOW = new Date("2027-02-15T12:00:00.000Z");
const P1 = "c0700000-0000-4000-8000-000000000421";
const SOPHIE = "e0700000-0000-4000-8000-000000000121";
const TERMS = currentTerms();
const FIRST_WEEK = 56_000;
const GOODWILL = 30_000;
const DEPOSIT = 15_000;

const line = (over: Record<string, unknown>) => ({
  id: "d0700000-0000-4000-8000-000000000021", kind: "first_week", placementId: P1, nannyId: null, hours: 28, hoursSource: "invoice",
  invoiceHours: 28, invoiceNumbers: ["INV-0003"], editReason: null, amountPence: FIRST_WEEK, note: null, createdAt: "2027-02-01T10:00:00.000Z", ...over,
});
const goodwill = line({ id: "d0700000-0000-4000-8000-000000000022", kind: "goodwill", placementId: null, nannyId: null, hours: null, hoursSource: null,
  invoiceHours: null, invoiceNumbers: null, amountPence: GOODWILL, note: "Mia's first week" });
const bill = (over: Record<string, unknown> = {}) => ({
  id: "f0700000-0000-4000-8000-000000000021", terms: TERMS, estimateSentAt: null, approvedAt: null, confirmedPlacementId: null,
  duePence: null, owedBackPence: null, chargeState: null, failureReason: null, linkSentAt: null, linkSendCount: 0, paidAt: null,
  paidPence: null, closedAt: null, ...over,
});
const panel = (over: Partial<BillPanel> = {}): BillPanel => ({
  parentUserId: PARENT, isDfy: true, currentPlacementId: P1, paymentDueAt: "2027-02-15T00:00:00.000Z",
  deposit: { depositPence: DEPOSIT, depositPaid: true, depositRefunded: false }, bill: bill() as never,
  lines: [line({}) as never], checkins: [], card: { brand: "visa", last4: "4242" },
  firstWeek: { placementId: P1, startDate: "2027-02-08", weekStart: "2027-02-08", invoice: { status: "found", hours: 28, numbers: ["INV-0003"] } },
  ...over,
});

const due = TERMS.feePence - FIRST_WEEK - DEPOSIT;
const approvedPanel = (over: Partial<BillPanel> = {}, billOver: Record<string, unknown> = {}) =>
  panel({ bill: bill({ approvedAt: "2027-02-15T12:00:00.000Z", confirmedPlacementId: P1, duePence: due, owedBackPence: 0, ...billOver }) as never, ...over });
const view = (p: BillPanel, over: Partial<BillView> = {}): BillView => ({
  panel: p, nannies: { [SOPHIE]: { first: "Sophie", full: "Sophie Taylor" } }, firstWeekNannyId: SOPHIE, confirmedNannyId: SOPHIE, estimateHours: 25, check: "none", ...over,
});
const approved = (over: Record<string, unknown> = {}) => ({
  status: "approved", duePence: due, owedBackPence: 0, firstWeekPence: FIRST_WEEK, confirmedPlacementId: P1, ...over,
});

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.readBillPanel.mockResolvedValue({ ok: true, value: panel() });
  m.approveBill.mockResolvedValue(approved());
  m.readBillView.mockResolvedValue({ status: "ok", view: view(approvedPanel()) });
  m.sendBillEmail.mockResolvedValue("sent");
});

describe("approveAndSend", () => {
  it("passes 06's hours and invoice numbers, read on the server, to bill_approve", async () => {
    await approveAndSend(PROOF, ADMIN, PARENT, NOW);
    expect(m.readBillPanel).toHaveBeenCalledWith(PROOF, ADMIN, PARENT);
    expect(m.approveBill).toHaveBeenCalledWith(PROOF, ADMIN, { parentUserId: PARENT, invoiceHours: 28, invoiceNumbers: ["INV-0003"] });
  });

  it.each([
    ["no invoice yet", { status: "none" }],
    ["the invoice read failed", { status: "read_failed" }],
  ])("%s → no invoice hours (BAI's entry or hours_missing decides)", async (_label, invoice) => {
    m.readBillPanel.mockResolvedValue({ ok: true, value: panel({ firstWeek: { placementId: P1, startDate: "2027-02-08", weekStart: "2027-02-08", invoice: invoice as never } }) });
    await approveAndSend(PROOF, ADMIN, PARENT, NOW);
    expect(m.approveBill).toHaveBeenCalledWith(PROOF, ADMIN, { parentUserId: PARENT, invoiceHours: null, invoiceNumbers: null });
  });

  it("no first-week placement → no invoice hours", async () => {
    m.readBillPanel.mockResolvedValue({ ok: true, value: panel({ firstWeek: null }) });
    await approveAndSend(PROOF, ADMIN, PARENT, NOW);
    expect(m.approveBill).toHaveBeenCalledWith(PROOF, ADMIN, { parentUserId: PARENT, invoiceHours: null, invoiceNumbers: null });
  });

  it("approved → reads the frozen bill and sends email B with every line and the saved card", async () => {
    m.readBillView.mockResolvedValue({ status: "ok", view: view(approvedPanel({ lines: [line({}) as never, goodwill as never] }, { duePence: due - GOODWILL })) });
    await expect(approveAndSend(PROOF, ADMIN, PARENT, NOW)).resolves.toEqual({ status: "approved", email: "sent" });
    expect(m.readBillView).toHaveBeenCalledWith(PROOF, ADMIN, PARENT, NOW);
    expect(m.sendBillEmail).toHaveBeenCalledWith(ADMIN, PARENT, {
      nannyFirstName: "Sophie",
      terms: TERMS,
      depositCreditPence: DEPOSIT,
      firstWeek: { hours: 28, pence: FIRST_WEEK },
      goodwill: [{ note: "Mia's first week", pence: GOODWILL }],
      duePence: due - GOODWILL,
      owedBackPence: 0,
      card: { brand: "visa", last4: "4242" },
    });
    expect(m.approveBill.mock.invocationCallOrder[0]).toBeLessThan(m.sendBillEmail.mock.invocationCallOrder[0]);
  });

  it("a refunded deposit gives no credit; no saved card → card null", async () => {
    const p = approvedPanel({ deposit: { depositPence: DEPOSIT, depositPaid: true, depositRefunded: true }, card: null }, { duePence: TERMS.feePence - FIRST_WEEK });
    m.readBillView.mockResolvedValue({ status: "ok", view: view(p) });
    await approveAndSend(PROOF, ADMIN, PARENT, NOW);
    expect(m.sendBillEmail.mock.calls[0][2]).toMatchObject({ depositCreditPence: 0, card: null, duePence: TERMS.feePence - FIRST_WEEK });
  });

  it("money owed back → the owed-back amount goes in the email", async () => {
    const big = TERMS.feePence;
    const p = approvedPanel({ lines: [line({}) as never, line({ ...goodwill, amountPence: big }) as never] }, { duePence: 0, owedBackPence: FIRST_WEEK + DEPOSIT });
    m.readBillView.mockResolvedValue({ status: "ok", view: view(p) });
    await expect(approveAndSend(PROOF, ADMIN, PARENT, NOW)).resolves.toEqual({ status: "approved", email: "sent" });
    expect(m.sendBillEmail.mock.calls[0][2]).toMatchObject({ duePence: 0, owedBackPence: FIRST_WEEK + DEPOSIT });
  });

  it.each(["no_email", "failed"] as const)("the email answers %s → approved, with that answer", async (mail) => {
    m.sendBillEmail.mockResolvedValue(mail);
    await expect(approveAndSend(PROOF, ADMIN, PARENT, NOW)).resolves.toEqual({ status: "approved", email: mail });
  });

  it.each([
    ["the lines don't add up to the approved amount", () => m.readBillView.mockResolvedValue({ status: "ok", view: view(approvedPanel({}, { duePence: due + 1 })) })],
    ["the view can't be read", () => m.readBillView.mockResolvedValue({ status: "error" })],
    ["the bill isn't approved in the view", () => m.readBillView.mockResolvedValue({ status: "ok", view: view(panel()) })],
    ["no first-week line", () => m.readBillView.mockResolvedValue({ status: "ok", view: view(approvedPanel({ lines: [] })) })],
    ["the first-week line has no amount", () => m.readBillView.mockResolvedValue({ status: "ok", view: view(approvedPanel({ lines: [line({ amountPence: null }) as never] })) })],
    ["no confirmed nanny's name", () => m.readBillView.mockResolvedValue({ status: "ok", view: view(approvedPanel(), { nannies: {} }) })],
    ["a goodwill line with no amount", () => m.readBillView.mockResolvedValue({ status: "ok", view: view(approvedPanel({ lines: [line({}) as never, line({ ...goodwill, amountPence: null }) as never] })) })],
    ["the view throws", () => m.readBillView.mockRejectedValue(new Error("down"))],
  ])("%s → approved, but no email (failed)", async (_label, arrange) => {
    arrange();
    await expect(approveAndSend(PROOF, ADMIN, PARENT, NOW)).resolves.toEqual({ status: "approved", email: "failed" });
    expect(m.sendBillEmail).not.toHaveBeenCalled();
  });

  it.each(["already", "not_due", "checkins_missing", "hours_missing", "invalid", "error"] as const)("bill_approve %s → that, with no email", async (status) => {
    m.approveBill.mockResolvedValue({ status });
    await expect(approveAndSend(PROOF, ADMIN, PARENT, NOW)).resolves.toEqual({ status });
    expect(m.readBillView).not.toHaveBeenCalled();
    expect(m.sendBillEmail).not.toHaveBeenCalled();
  });

  it.each([
    ["the panel read fails", { ok: false, status: "error" }, "error"],
    ["the panel read is invalid", { ok: false, status: "invalid" }, "invalid"],
    ["no family row", { ok: true, value: null }, "invalid"],
  ])("%s → %s before bill_approve", async (_label, read, status) => {
    m.readBillPanel.mockResolvedValue(read);
    await expect(approveAndSend(PROOF, ADMIN, PARENT, NOW)).resolves.toEqual({ status });
    expect(m.approveBill).not.toHaveBeenCalled();
  });

  it("no bill on the family row → invalid before bill_approve", async () => {
    m.readBillPanel.mockResolvedValue({ ok: true, value: panel({ bill: null }) });
    await expect(approveAndSend(PROOF, ADMIN, PARENT, NOW)).resolves.toEqual({ status: "invalid" });
    expect(m.approveBill).not.toHaveBeenCalled();
  });
});
