/**
 * The Bill panel (plan 07 row B7; brief §3, §7; 07a handoffs 5 and 8): each brief §3 state renders its words and its
 * one control, each control calls its action with the parent id and the typed request, every refusal is an amber
 * `role="alert"` line, and the page refreshes after each action. A load error shows "couldn't load" with a retry,
 * never an empty panel. The wording itself is `balance-model.test.ts`'s.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({
  refresh: vi.fn(),
  addBalanceGoodwill: vi.fn(),
  removeBalanceLine: vi.fn(),
  setBalanceHours: vi.fn(),
  recordBalanceCheckin: vi.fn(),
  approveBalance: vi.fn(),
  chargeBalance: vi.fn(),
  emailBalanceLink: vi.fn(),
  closeBalanceAtZero: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }));
vi.mock("@/lib/payments/balance/actions/add-goodwill", () => ({ addBalanceGoodwill: h.addBalanceGoodwill }));
vi.mock("@/lib/payments/balance/actions/remove-line", () => ({ removeBalanceLine: h.removeBalanceLine }));
vi.mock("@/lib/payments/balance/actions/set-hours", () => ({ setBalanceHours: h.setBalanceHours }));
vi.mock("@/lib/payments/balance/actions/record-checkin", () => ({ recordBalanceCheckin: h.recordBalanceCheckin }));
vi.mock("@/lib/payments/balance/actions/approve", () => ({ approveBalance: h.approveBalance }));
vi.mock("@/lib/payments/balance/actions/charge", () => ({ chargeBalance: h.chargeBalance }));
vi.mock("@/lib/payments/balance/actions/email-link", () => ({ emailBalanceLink: h.emailBalanceLink }));
vi.mock("@/lib/payments/balance/actions/close-zero", () => ({ closeBalanceAtZero: h.closeBalanceAtZero }));

import type { BillPanel } from "@/lib/payments/balance/read";
import { currentTerms } from "@/lib/payments/balance/terms";
import type { BillView, BillViewResult } from "@/lib/payments/balance/view";
import { BalancePanel } from "./BalancePanel";

const PARENT = "b0700000-0000-4000-8000-000000000095";
const P1 = "c0700000-0000-4000-8000-000000000495";
const SOPHIE = "e0700000-0000-4000-8000-000000000195";
const GW = "d0700000-0000-4000-8000-000000000096";
const BEFORE_DUE = Date.parse("2027-02-10T12:00:00.000Z");
const AFTER_DUE = Date.parse("2027-02-16T12:00:00.000Z");

type Row = Record<string, unknown>;
const firstLine = (over: Row = {}) => ({
  id: "d0700000-0000-4000-8000-000000000095", kind: "first_week", placementId: P1, nannyId: null, hours: null, hoursSource: null,
  invoiceHours: null, invoiceNumbers: null, editReason: null, amountPence: null, note: null, createdAt: "2027-02-05T10:00:00.000Z", ...over,
});
const goodwill = { ...firstLine(), id: GW, kind: "goodwill", placementId: null, nannyId: null, amountPence: 30_000, note: "Mia's first week" };
const bill = (over: Row = {}) => ({
  id: "f0700000-0000-4000-8000-000000000095", terms: currentTerms(), estimateSentAt: "2027-02-05T10:00:00.000Z", approvedAt: null,
  confirmedPlacementId: null, duePence: null, owedBackPence: null, chargeState: null, failureReason: null, linkSentAt: null, linkSendCount: 0,
  paidAt: null, paidPence: null, closedAt: null, ...over,
});
const found = { placementId: P1, startDate: "2027-02-08", weekStart: "2027-02-08", invoice: { status: "found", hours: 28, numbers: ["INV-0003"] } };
const noInvoice = { ...found, invoice: { status: "none" } };
const ticks = [
  { id: "d0700000-0000-4000-8000-000000000097", placementId: P1, side: "family", note: "Going well", recordedAt: "2027-02-15T09:00:00.000Z" },
  { id: "d0700000-0000-4000-8000-000000000098", placementId: P1, side: "nanny", note: "Happy", recordedAt: "2027-02-15T09:30:00.000Z" },
];
const panel = (over: Partial<BillPanel> = {}): BillPanel => ({
  parentUserId: PARENT, isDfy: true, currentPlacementId: P1, paymentDueAt: "2027-02-15T00:00:00.000Z",
  deposit: { depositPence: 15_000, depositPaid: true, depositRefunded: false }, bill: bill() as never, lines: [firstLine() as never],
  checkins: [], card: { brand: "visa", last4: "4242" }, firstWeek: found as never, ...over,
});
const ok = (p: Partial<BillPanel> = {}, over: Partial<BillView> = {}): BillViewResult => ({
  status: "ok",
  view: { panel: panel(p), nannies: { [SOPHIE]: { first: "Sophie", full: "Sophie Taylor" } }, firstWeekNannyId: SOPHIE, confirmedNannyId: null, estimateHours: 25,
    check: "none", ...over },
});
const approved = (billOver: Row = {}, p: Partial<BillPanel> = {}) =>
  ok({ bill: bill({ approvedAt: "2027-02-15T12:00:00.000Z", confirmedPlacementId: P1, duePence: 79_000, owedBackPence: 0, ...billOver }) as never,
    lines: [firstLine({ hours: 28, hoursSource: "invoice", invoiceHours: 28, invoiceNumbers: ["INV-0003"], amountPence: 56_000 }) as never], ...p }, { confirmedNannyId: SOPHIE });

const show = (result: BillViewResult, nowMs = BEFORE_DUE) => render(<BalancePanel parentUserId={PARENT} result={result} nowMs={nowMs} />);
const button = (name: string | RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  Object.values(h).forEach((fn) => fn.mockReset());
  [h.addBalanceGoodwill, h.removeBalanceLine, h.setBalanceHours, h.recordBalanceCheckin].forEach((fn) => fn.mockResolvedValue({ ok: true }));
  h.approveBalance.mockResolvedValue({ ok: true, email: "sent" });
  h.chargeBalance.mockResolvedValue({ ok: true, status: "paid", pence: 79_000 });
  h.emailBalanceLink.mockResolvedValue({ ok: true, status: "sent", count: 1 });
  h.closeBalanceAtZero.mockResolvedValue({ ok: true, owedBackPence: 0 });
});

describe("BalancePanel — load", () => {
  it("a load error → 'couldn't load' as an alert, and Try again refreshes (handoff 5)", async () => {
    show({ status: "error" });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load the bill — try again.");
    expect(screen.queryByTestId("bill-lines")).toBeNull();
    await userEvent.click(button("Try again"));
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("no family row, or not a done-for-you family → nothing", () => {
    const { container, rerender } = show({ status: "none" });
    expect(container).toBeEmptyDOMElement();
    rerender(<BalancePanel parentUserId={PARENT} result={ok({ isDfy: false })} nowMs={BEFORE_DUE} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("BalancePanel — before approval", () => {
  it("the lines, the balance and 'Check-in from 15 Feb 2027'", () => {
    show(ok());
    const lines = screen.getByTestId("bill-lines");
    expect(within(lines).getByText("Placement fee")).toBeInTheDocument();
    expect(within(lines).getByText("28 hrs × £20.00 · from INV-0003 (Sophie Taylor)")).toBeInTheDocument();
    expect(within(lines).getByText("£790.00")).toBeInTheDocument();
    expect(screen.getByText("Check-in from 15 Feb 2027")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Bill" })).toBeInTheDocument();
  });

  it("Edit hours needs the hours and a reason, then sends 'edited'", async () => {
    show(ok());
    const save = button("Edit hours");
    const hours = screen.getByLabelText("Hours for the first week");
    await userEvent.clear(hours);
    await userEvent.type(hours, "30");
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Reason for the change"), "She worked Saturday too");
    await userEvent.click(save);
    expect(h.setBalanceHours).toHaveBeenCalledWith(PARENT, { source: "edited", hours: 30, reason: "She worked Saturday too" });
    expect(h.refresh).toHaveBeenCalled();
  });

  it("with no invoice, 'Save hours' sends 'hand' with no reason; bad hours keep it disabled", async () => {
    show(ok({ firstWeek: noInvoice as never }));
    expect(screen.queryByLabelText("Reason for the change")).toBeNull();
    const hours = screen.getByLabelText("Hours for the first week");
    await userEvent.type(hours, "28.1");
    expect(button("Save hours")).toBeDisabled();
    await userEvent.clear(hours);
    await userEvent.type(hours, "28");
    await userEvent.click(button("Save hours"));
    expect(h.setBalanceHours).toHaveBeenCalledWith(PARENT, { source: "hand", hours: 28, reason: null });
  });

  it("Add Placement Guarantee line sends the pence and the reason, kind goodwill", async () => {
    show(ok());
    const add = button("Add Placement Guarantee line");
    await userEvent.type(screen.getByLabelText("Placement Guarantee amount (£)"), "300");
    expect(add).toBeDisabled();
    await userEvent.type(screen.getByLabelText("What it covers (the family sees this on their bill)"), "Mia's first week");
    await userEvent.click(add);
    expect(h.addBalanceGoodwill).toHaveBeenCalledWith(PARENT, { kind: "goodwill", pence: 30_000, note: "Mia's first week" });
  });

  it("a refused goodwill line keeps what was typed; an added one clears the form", async () => {
    h.addBalanceGoodwill.mockResolvedValueOnce({ ok: false, error: "approved" });
    show(ok());
    const amount = screen.getByLabelText("Placement Guarantee amount (£)");
    const reason = screen.getByLabelText("What it covers (the family sees this on their bill)");
    await userEvent.type(amount, "300");
    await userEvent.type(reason, "Mia's first week");
    await userEvent.click(button("Add Placement Guarantee line"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The bill is approved — its lines are locked.");
    expect([amount, reason].map((i) => (i as HTMLInputElement).value)).toEqual(["300", "Mia's first week"]);
    await userEvent.click(button("Add Placement Guarantee line"));
    expect(h.addBalanceGoodwill).toHaveBeenCalledTimes(2);
    expect([amount, reason].map((i) => (i as HTMLInputElement).value)).toEqual(["", ""]);
  });

  it("a refused check-in keeps its note", async () => {
    h.recordBalanceCheckin.mockResolvedValueOnce({ ok: false, error: "no_placement" });
    show(ok(), AFTER_DUE);
    const note = screen.getByLabelText("Note: checked in with the family");
    await userEvent.type(note, "Going well");
    await userEvent.click(button("Checked in with the family"));
    expect(await screen.findByRole("alert")).toHaveTextContent("There's no current placement to check in on.");
    expect((note as HTMLInputElement).value).toBe("Going well");
  });

  it("the hours field follows the bill after a refresh (an edit elsewhere, or the invoice arriving)", () => {
    const { rerender } = show(ok({ firstWeek: noInvoice as never }));
    expect((screen.getByLabelText("Hours for the first week") as HTMLInputElement).value).toBe("");
    rerender(<BalancePanel parentUserId={PARENT} result={ok()} nowMs={BEFORE_DUE} />);
    expect((screen.getByLabelText("Hours for the first week") as HTMLInputElement).value).toBe("28");
    expect(screen.getByLabelText("Reason for the change")).toBeInTheDocument();
  });

  it("Remove on a goodwill line sends its id; a refusal shows as an alert", async () => {
    h.removeBalanceLine.mockResolvedValue({ ok: false, error: "approved" });
    show(ok({ lines: [firstLine() as never, goodwill as never] }));
    await userEvent.click(button("Remove Mia's first week · Placement Guarantee"));
    expect(h.removeBalanceLine).toHaveBeenCalledWith(PARENT, { lineId: GW });
    expect(await screen.findByRole("alert")).toHaveTextContent("The bill is approved — its lines are locked.");
  });

  it("due: the 'Check-in due' badge; each tick takes a note; 'Not happy yet' needs none", async () => {
    show(ok(), AFTER_DUE);
    expect(screen.getByText("Check-in due")).toBeInTheDocument();
    const family = button("Checked in with the family");
    expect(family).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Note: checked in with the family"), "Going well");
    await userEvent.click(family);
    expect(h.recordBalanceCheckin).toHaveBeenCalledWith(PARENT, { side: "family", note: "Going well" });
    await userEvent.click(button("Not happy yet — keep working"));
    expect(h.recordBalanceCheckin).toHaveBeenLastCalledWith(PARENT, { side: "not_happy", note: null });
  });

  it("Approve is disabled with what it needs, then enabled once both ticks are in", async () => {
    const { rerender } = show(ok(), AFTER_DUE);
    expect(button("Approve and send bill")).toBeDisabled();
    expect(screen.getByText("Needs: both check-ins.")).toBeInTheDocument();
    rerender(<BalancePanel parentUserId={PARENT} result={ok({ checkins: ticks as never })} nowMs={AFTER_DUE} />);
    expect(screen.getByText(/Checked in with the family · 15 Feb 2027 — Going well/)).toBeInTheDocument();
    await userEvent.click(button("Approve and send bill"));
    expect(h.approveBalance).toHaveBeenCalledWith(PARENT);
  });

  it("Approve's button is described by what it still needs; a done action moves focus to the Bill heading", async () => {
    const { rerender } = show(ok(), AFTER_DUE);
    expect(button("Approve and send bill")).toHaveAccessibleDescription("Needs: both check-ins.");
    rerender(<BalancePanel parentUserId={PARENT} result={ok({ checkins: ticks as never })} nowMs={AFTER_DUE} />);
    await userEvent.click(button("Approve and send bill"));
    expect(screen.getByRole("heading", { name: "Bill" })).toHaveFocus();
  });

  it("approved but the email didn't go → said as an alert", async () => {
    h.approveBalance.mockResolvedValue({ ok: true, email: "no_email" });
    show(ok({ checkins: ticks as never }), AFTER_DUE);
    await userEvent.click(button("Approve and send bill"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Approved. The bill email didn't go: she has no usable email address.");
  });
});

describe("BalancePanel — after approval", () => {
  it("Charge £790.00 to saved card, once even on a double click", async () => {
    h.chargeBalance.mockReturnValue(new Promise(() => {}));
    show(approved(), AFTER_DUE);
    expect(screen.queryByRole("button", { name: "Approve and send bill" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    expect(screen.getByText("Confirmed nanny: Sophie Taylor · 15 Feb 2027")).toBeInTheDocument();
    const charge = button("Charge £790.00 to saved card (Visa •••• 4242)");
    await userEvent.dblClick(charge);
    expect(h.chargeBalance).toHaveBeenCalledTimes(1);
    expect(h.chargeBalance).toHaveBeenCalledWith(PARENT);
    expect(charge).toBeDisabled();
  });

  it("'Could not start the charge — try again' (R6) as an alert", async () => {
    h.chargeBalance.mockResolvedValue({ ok: false, error: "try_again" });
    show(approved(), AFTER_DUE);
    await userEvent.click(button(/^Charge/));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not start the charge — try again");
  });

  it("an action that throws → 'Something went wrong — try again.'", async () => {
    h.chargeBalance.mockRejectedValue(new Error("network"));
    show(approved(), AFTER_DUE);
    await userEvent.click(button(/^Charge/));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong — try again.");
  });

  it("no saved card → Email payment link", async () => {
    show(approved({}, { card: null }), AFTER_DUE);
    await userEvent.click(button("Email payment link"));
    expect(h.emailBalanceLink).toHaveBeenCalledWith(PARENT);
  });

  it("charging → 'Charging…' and no button", () => {
    show(approved({ chargeState: "charging" }), AFTER_DUE);
    expect(screen.getByTestId("balance-status")).toHaveTextContent("Charging…");
    expect(screen.queryByRole("button", { name: /^Charge|payment link|Resend/ })).toBeNull();
  });

  it("failed, link sent → the reason, when it went, and Resend link", async () => {
    show(approved({ chargeState: "link", failureReason: "authentication_required", linkSentAt: "2027-02-15T13:00:00.000Z", linkSendCount: 1 }), AFTER_DUE);
    expect(screen.getByTestId("balance-status")).toHaveTextContent("Charge failed — your bank needs you to confirm");
    expect(screen.getByText(/^Link emailed 15 Feb 2027/)).toBeInTheDocument();
    await userEvent.click(button("Resend link"));
    expect(h.emailBalanceLink).toHaveBeenCalledWith(PARENT);
  });

  it("paid → 'Paid £790.00 · 15 Feb 2027', no button", () => {
    show(approved({ chargeState: "paid", paidAt: "2027-02-15T13:00:00.000Z", paidPence: 79_000 }), AFTER_DUE);
    expect(screen.getByRole("status")).toHaveTextContent("Paid £790.00 · 15 Feb 2027");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("£0 → 'Nothing to charge — no fee' and Close bill at £0", async () => {
    show(approved({ duePence: 0, owedBackPence: 0 }), AFTER_DUE);
    expect(screen.getByTestId("balance-status")).toHaveTextContent("Nothing to charge — no fee");
    await userEvent.click(button("Close bill at £0"));
    expect(h.closeBalanceAtZero).toHaveBeenCalledWith(PARENT);
  });

  it("owed back → '£150.00 owed back — refund by hand', linked to the refund steps", () => {
    show(approved({ duePence: 0, owedBackPence: 15_000 }), AFTER_DUE);
    expect(screen.getByText(/£150.00 owed back — refund by hand/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the refund steps" })).toHaveAttribute("href", "/admin/guarantees");
  });
});
