/**
 * The Bill panel's state and wording, as pure functions (plan 07 row B7; ledger + B17; brief §0, §3; 07a handoffs
 * 3–5). One test per brief §3 state, the edge cases the panel shows, and the action messages.
 */
import { describe, expect, it } from "vitest";
import type { BillPanel } from "@/lib/payments/balance/read";
import { currentTerms } from "@/lib/payments/balance/terms";
import type { BillView } from "@/lib/payments/balance/view";
import { balanceMessage, buildBalanceModel, resultNotice } from "./balance-model";

const PARENT = "b0700000-0000-4000-8000-000000000091";
const P1 = "c0700000-0000-4000-8000-000000000491";
const P2 = "c0700000-0000-4000-8000-000000000492";
const SOPHIE = "e0700000-0000-4000-8000-000000000191";
const MIA = "e0700000-0000-4000-8000-000000000192";
const FW = "d0700000-0000-4000-8000-000000000091";
const GW = "d0700000-0000-4000-8000-000000000092";
const DUE_AT = "2027-02-15T00:00:00.000Z";
const BEFORE_DUE = Date.parse("2027-02-10T12:00:00.000Z");
const AFTER_DUE = Date.parse("2027-02-16T12:00:00.000Z");
const MINUS = "−";

type Row = Record<string, unknown>;
// The first-week line carries no nanny id (07a's SQL writes only its placement); the view names the placement's nanny.
const firstLine = (over: Row = {}) => ({
  id: FW, kind: "first_week", placementId: P1, nannyId: null, hours: null, hoursSource: null, invoiceHours: null, invoiceNumbers: null,
  editReason: null, amountPence: null, note: null, createdAt: "2027-02-05T10:00:00.000Z", ...over,
});
const goodwillLine = (over: Row = {}) => ({
  ...firstLine(), id: GW, kind: "goodwill", placementId: null, nannyId: null, amountPence: 30_000, note: "Mia's first week, after the first nanny didn't work out",
  createdAt: "2027-02-06T10:00:00.000Z", ...over,
});
const bill = (over: Row = {}) => ({
  id: "f0700000-0000-4000-8000-000000000091", terms: currentTerms(), estimateSentAt: "2027-02-05T10:00:00.000Z", approvedAt: null,
  confirmedPlacementId: null, duePence: null, owedBackPence: null, chargeState: null, failureReason: null, linkSentAt: null, linkSendCount: 0,
  paidAt: null, paidPence: null, closedAt: null, ...over,
});
const invoice = (status: "found" | "none" | "read_failed", hours = 28) =>
  ({ placementId: P1, startDate: "2027-02-08", weekStart: "2027-02-08", invoice: status === "found" ? { status, hours, numbers: ["INV-0003"] } : { status } });
const checkin = (side: string, note: string | null, placementId = P1) =>
  ({ id: `d0700000-0000-4000-8000-0000000001${side.length}${note?.length ?? 0}`, placementId, side, note, recordedAt: "2027-02-15T09:00:00.000Z" });

const panel = (over: Partial<BillPanel> = {}): BillPanel => ({
  parentUserId: PARENT, isDfy: true, currentPlacementId: P1, paymentDueAt: DUE_AT,
  deposit: { depositPence: 15_000, depositPaid: true, depositRefunded: false }, bill: bill() as never, lines: [firstLine() as never],
  checkins: [], card: { brand: "visa", last4: "4242" }, firstWeek: invoice("none") as never, ...over,
});
const view = (p: Partial<BillPanel> = {}, over: Partial<BillView> = {}): BillView => ({
  panel: panel(p), nannies: { [SOPHIE]: { first: "Sophie", full: "Sophie Taylor" }, [MIA]: { first: "Mia", full: "Mia Jones" } },
  firstWeekNannyId: SOPHIE, confirmedNannyId: null, estimateHours: 25, check: "none", ...over,
});
const approvedBill = (over: Row = {}) => bill({ approvedAt: "2027-02-15T12:00:00.000Z", confirmedPlacementId: P1, duePence: 79_000, owedBackPence: 0, ...over });
const approvedView = (billOver: Row = {}, p: Partial<BillPanel> = {}) =>
  view({ bill: approvedBill(billOver) as never, lines: [firstLine({ hours: 28, hoursSource: "invoice", invoiceHours: 28, invoiceNumbers: ["INV-0003"], amountPence: 56_000 }) as never], ...p }, { confirmedNannyId: SOPHIE });
const ticks = [checkin("family", "All good"), checkin("nanny", "Happy")];

const amounts = (m: ReturnType<typeof buildBalanceModel>) => m.lines.map((l) => [l.label, l.amount]);

describe("buildBalanceModel — before the first placement", () => {
  it("fee, deposit and 'First week: added when the first nanny is placed'; goodwill can be added", () => {
    const m = buildBalanceModel(view({ bill: null, lines: [], currentPlacementId: null, firstWeek: null, paymentDueAt: null }), BEFORE_DUE);
    expect(amounts(m)).toEqual([["Placement fee", "£1,500.00"], ["Deposit paid", `${MINUS}£150.00`], ["First week", null]]);
    expect(m.lines[2].detail).toBe("added when the first nanny is placed");
    expect(m.canAddGoodwill).toBe(true);
    expect([m.hours, m.approve, m.checkins, m.action, m.total]).toEqual([null, null, null, null, null]);
  });

  it("a goodwill line added before the placement shows, removable, with when it was added", () => {
    const m = buildBalanceModel(view({ bill: null, lines: [goodwillLine() as never], currentPlacementId: null, firstWeek: null }), BEFORE_DUE);
    expect(m.lines.at(-1)).toMatchObject({ label: "Mia's first week, after the first nanny didn't work out · Placement Guarantee", amount: `${MINUS}£300.00`, lineId: GW, added: "added 6 Feb 2027" });
  });

  it("a guarantee line with no reason still names the Placement Guarantee", () => {
    const m = buildBalanceModel(view({ bill: null, lines: [goodwillLine({ note: null }) as never], currentPlacementId: null, firstWeek: null }), BEFORE_DUE);
    expect(m.lines.at(-1)).toMatchObject({ label: "Placement Guarantee", lineId: GW });
  });

  it("no deposit paid → the deposit line reads £0.00", () => {
    const m = buildBalanceModel(view({ deposit: { depositPence: null, depositPaid: false, depositRefunded: false } }), BEFORE_DUE);
    expect(m.lines[1]).toMatchObject({ label: "Deposit paid", amount: "£0.00", detail: "no deposit paid" });
  });

  it("a refunded deposit → £0.00, 'refunded'", () => {
    const m = buildBalanceModel(view({ deposit: { depositPence: 15_000, depositPaid: true, depositRefunded: true } }), BEFORE_DUE);
    expect(m.lines[1]).toMatchObject({ amount: "£0.00", detail: "refunded" });
  });
});

describe("buildBalanceModel — placed, no first-week invoice yet", () => {
  it("'waiting for Sophie's first-week invoice' with the estimate, and 'about £850.00'", () => {
    const m = buildBalanceModel(view(), BEFORE_DUE);
    expect(m.lines[2]).toMatchObject({ label: "First week", amount: null, detail: `waiting for Sophie's first-week invoice · estimate 25 hrs × £20.00 = ${MINUS}£500.00` });
    expect(m.total).toEqual({ label: "Balance (estimate)", amount: "about £850.00" });
    expect(m.hours).toEqual({ mode: "enter", current: null });
    expect(m.checkinFrom).toBe("Check-in from 15 Feb 2027");
    expect(m.dueBadge).toBe(false);
  });

  it("no first-week nanny in the view → 'waiting for the nanny's first-week invoice'", () => {
    const m = buildBalanceModel(view({}, { firstWeekNannyId: null, estimateHours: null }), BEFORE_DUE);
    expect(m.lines[2].detail).toBe("waiting for the nanny's first-week invoice");
  });

  it("no hours on the position → no estimate and no balance", () => {
    const m = buildBalanceModel(view({}, { estimateHours: null }), BEFORE_DUE);
    expect(m.lines[2].detail).toBe("waiting for Sophie's first-week invoice");
    expect(m.total).toBeNull();
  });

  it("the invoice read failed → 'No first-week invoice yet — enter the hours'", () => {
    const m = buildBalanceModel(view({ firstWeek: invoice("read_failed") as never }, { estimateHours: null }), BEFORE_DUE);
    expect(m.lines[2].detail).toBe("No first-week invoice yet — enter the hours");
    expect(m.hours).toEqual({ mode: "enter", current: null });
  });

  it("entered by hand: 28 → £790.00, 'entered by hand'", () => {
    const m = buildBalanceModel(view({ lines: [firstLine({ hours: 28, hoursSource: "hand" }) as never] }), BEFORE_DUE);
    expect(m.lines[2]).toMatchObject({ amount: `${MINUS}£560.00`, detail: "28 hrs × £20.00 · entered by hand" });
    expect(m.total).toEqual({ label: "Balance", amount: "£790.00" });
    expect(m.hours).toEqual({ mode: "enter", current: 28 });
  });

  it("no estimate email was sent → said plainly (handoff 3)", () => {
    const m = buildBalanceModel(view({ bill: bill({ estimateSentAt: null }) as never }), BEFORE_DUE);
    expect(m.notes).toContain("No estimate email was sent.");
  });

  it("no first-week line on an open bill → said plainly (handoff 4)", () => {
    const m = buildBalanceModel(view({ lines: [] }), BEFORE_DUE);
    expect(m.lines[2]).toMatchObject({ label: "First week", amount: null, detail: "No first-week line" });
    expect(m.hours).toBeNull();
    expect(m.approve?.enabled).toBe(false);
  });
});

describe("buildBalanceModel — placed, invoice in", () => {
  it("'28 hrs × £20.00 · from INV-0003 (Sophie Taylor)', balance £790.00, 'Edit hours'", () => {
    const m = buildBalanceModel(view({ firstWeek: invoice("found") as never }), BEFORE_DUE);
    expect(m.lines[2]).toMatchObject({ amount: `${MINUS}£560.00`, detail: "28 hrs × £20.00 · from INV-0003 (Sophie Taylor)" });
    expect(m.total).toEqual({ label: "Balance", amount: "£790.00" });
    expect(m.hours).toEqual({ mode: "edit", current: 28 });
  });

  it("40 hours → 37.5 × £20.00 = £750.00, 'capped at 37.5'", () => {
    const m = buildBalanceModel(view({ firstWeek: invoice("found", 40) as never }), BEFORE_DUE);
    expect(m.lines[2]).toMatchObject({ amount: `${MINUS}£750.00`, detail: "37.5 hrs × £20.00 · from INV-0003 (Sophie Taylor) · capped at 37.5" });
    expect(m.total).toEqual({ label: "Balance", amount: "£600.00" });
  });

  it("an invoice whose hours the bill can't take (37.33) → says so and asks for an edit, never 'waiting'", () => {
    const m = buildBalanceModel(view({ firstWeek: invoice("found", 37.33) as never }), BEFORE_DUE);
    expect(m.lines[2]).toMatchObject({ amount: null, detail: "invoice says 37.33 hrs — not in quarter hours; edit the hours, with a reason" });
    expect(m.hours).toEqual({ mode: "edit", current: null });
    expect(m.approve?.blockers).toContain("the first week's hours");
  });

  it("edited 28 → 30 with a reason: £600.00, balance £750.00, the invoice's 28 beside it", () => {
    const m = buildBalanceModel(view({ firstWeek: invoice("found") as never, lines: [firstLine({ hours: 30, hoursSource: "edited", editReason: "Saturday too" }) as never] }), BEFORE_DUE);
    expect(m.lines[2]).toMatchObject({ amount: `${MINUS}£600.00`, detail: "30 hrs × £20.00 · edited · invoice says 28 · Saturday too" });
    expect(m.total).toEqual({ label: "Balance", amount: "£750.00" });
  });

  it("a goodwill line lowers the balance by its amount", () => {
    const m = buildBalanceModel(view({ firstWeek: invoice("found") as never, lines: [firstLine() as never, goodwillLine() as never] }), BEFORE_DUE);
    expect(m.total).toEqual({ label: "Balance", amount: "£490.00" });
  });

  it("lines totalling £1,500.00 → '£150.00 owed back'", () => {
    const m = buildBalanceModel(view({ firstWeek: invoice("found") as never, lines: [firstLine() as never, goodwillLine({ amountPence: 94_000 }) as never] }), BEFORE_DUE);
    expect(m.total).toEqual({ label: "Owed back", amount: "£150.00" });
  });
});

describe("buildBalanceModel — check-ins and approval", () => {
  it("due → the 'Check-in due' badge, both ticks open, Approve blocked until they're ticked", () => {
    const m = buildBalanceModel(view({ firstWeek: invoice("found") as never }), AFTER_DUE);
    expect(m.dueBadge).toBe(true);
    expect(m.checkinFrom).toBeNull();
    expect(m.checkins).toEqual({ family: null, nanny: null, notHappy: [] });
    expect(m.approve).toEqual({ enabled: false, blockers: ["both check-ins"] });
  });

  it("both ticks, due, hours known → Approve enabled", () => {
    const m = buildBalanceModel(view({ firstWeek: invoice("found") as never, checkins: ticks as never }), AFTER_DUE);
    expect(m.checkins?.family).toEqual({ note: "All good", at: "15 Feb 2027" });
    expect(m.approve).toEqual({ enabled: true, blockers: [] });
  });

  it("not due yet, no hours, no ticks → every blocker named", () => {
    const m = buildBalanceModel(view({}, { estimateHours: null }), BEFORE_DUE);
    expect(m.approve).toEqual({ enabled: false, blockers: ["both check-ins", "the check-in date (15 Feb 2027)", "the first week's hours"] });
  });

  it("ticks for an earlier placement don't count; 'not happy' entries are listed", () => {
    const m = buildBalanceModel(view({ firstWeek: invoice("found") as never, currentPlacementId: P2,
      checkins: [checkin("family", "x", P1), checkin("nanny", "y", P1), checkin("not_happy", "Still settling in", P2)] as never }), AFTER_DUE);
    expect(m.checkins).toEqual({ family: null, nanny: null, notHappy: [{ note: "Still settling in", at: "15 Feb 2027" }] });
    expect(m.approve?.enabled).toBe(false);
  });

  it("no current placement → no ticks", () => {
    const m = buildBalanceModel(view({ currentPlacementId: null }), AFTER_DUE);
    expect(m.checkins).toBeNull();
  });
});

describe("buildBalanceModel — approved", () => {
  it("saved card → 'Charge £790.00 to saved card (Visa •••• 4242)', the confirmed nanny, lines locked", () => {
    const m = buildBalanceModel(approvedView(), AFTER_DUE);
    expect(m.action).toEqual({ kind: "charge", label: "Charge £790.00 to saved card (Visa •••• 4242)" });
    expect(m.confirmed).toBe("Confirmed nanny: Sophie Taylor · 15 Feb 2027");
    expect(m.total).toEqual({ label: "Balance", amount: "£790.00" });
    expect([m.canAddGoodwill, m.hours, m.approve, m.checkins, m.dueBadge]).toEqual([false, null, null, null, false]);
    expect(m.lines.every((l) => l.lineId === null)).toBe(true);
    expect(m.lines[2].detail).toBe("28 hrs × £20.00 · from INV-0003 (Sophie Taylor)");
  });

  it("no saved card → 'Email payment link'", () => {
    const m = buildBalanceModel(approvedView({}, { card: null }), AFTER_DUE);
    expect(m.action).toEqual({ kind: "email_link", label: "Email payment link" });
  });

  it("paid by an old link (bill_paid_at, no charge of the panel's) → 'Paid by link · <date>' and no button", () => {
    const m = buildBalanceModel(approvedView({ paidAt: "2027-02-16T09:00:00.000Z", paidPence: 79_000 }), AFTER_DUE);
    expect(m.status).toBe("Paid by link · 16 Feb 2027");
    expect(m.action).toBeNull();
  });

  it("paid by an old link before approval → 'Paid by link · <date>', no approve and no goodwill", () => {
    const m = buildBalanceModel(view({ bill: bill({ paidAt: "2027-02-16T09:00:00.000Z", paidPence: 79_000 }) as never }), AFTER_DUE);
    expect(m.status).toBe("Paid by link · 16 Feb 2027");
    expect([m.action, m.approve, m.canAddGoodwill, m.dueBadge]).toEqual([null, null, false, false]);
  });

  it("charging → 'Charging…' and no button", () => {
    const m = buildBalanceModel(approvedView({ chargeState: "charging" }), AFTER_DUE);
    expect(m.status).toBe("Charging…");
    expect(m.action).toBeNull();
  });

  it("paid → 'Paid £790.00 · 15 Feb 2027'", () => {
    const m = buildBalanceModel(approvedView({ chargeState: "paid", paidAt: "2027-02-15T13:00:00.000Z", paidPence: 79_000 }), AFTER_DUE);
    expect(m.status).toBe("Paid £790.00 · 15 Feb 2027");
    expect(m.action).toBeNull();
  });

  it.each([
    ["link", "authentication_required", "Charge failed — your bank needs you to confirm"],
    ["link", "card_declined", "Charge failed — card declined"],
    ["failed", null, "Charge failed"],
  ])("%s after a failed charge (%s), link sent → the reason, 'Link emailed …', 'Resend link'", (state, reason, words) => {
    const m = buildBalanceModel(approvedView({ chargeState: state, failureReason: reason, linkSentAt: "2027-02-15T13:00:00.000Z", linkSendCount: 1 }), AFTER_DUE);
    expect(m.status).toBe(words);
    expect(m.linkNote).toMatch(/^Link emailed 15 Feb 2027, \d{1,2}:\d{2}/);
    expect(m.action).toEqual({ kind: "resend_link", label: "Resend link" });
  });

  it("failed, the link never emailed → 'Email payment link' (R7)", () => {
    const m = buildBalanceModel(approvedView({ chargeState: "failed", failureReason: "card_declined" }), AFTER_DUE);
    expect(m.linkNote).toBeNull();
    expect(m.action).toEqual({ kind: "email_link", label: "Email payment link" });
  });

  it("link emailed three times → the count, 'Resend link'", () => {
    const m = buildBalanceModel(approvedView({ chargeState: "link", linkSentAt: "2027-02-15T13:00:00.000Z", linkSendCount: 3 }, { card: null }), AFTER_DUE);
    expect(m.status).toBe("Payment link emailed");
    expect(m.linkNote).toMatch(/· 3 times$/);
    expect(m.action).toEqual({ kind: "resend_link", label: "Resend link" });
  });

  it("approved at £0 → 'Nothing to charge — no fee' and 'Close bill at £0'", () => {
    const m = buildBalanceModel(approvedView({ duePence: 0, owedBackPence: 0 }), AFTER_DUE);
    expect(m.status).toBe("Nothing to charge — no fee");
    expect(m.action).toEqual({ kind: "close_zero", label: "Close bill at £0" });
    expect(m.total).toEqual({ label: "Balance", amount: "£0.00" });
  });

  it("approved below £0 → '£150.00 owed back — refund by hand', linked to 08's page; Close still offered", () => {
    const m = buildBalanceModel(approvedView({ duePence: 0, owedBackPence: 15_000 }), AFTER_DUE);
    expect(m.owedBack).toEqual({ text: "£150.00 owed back — refund by hand", href: "/admin/guarantees" });
    expect(m.total).toEqual({ label: "Owed back", amount: "£150.00" });
    expect(m.action?.kind).toBe("close_zero");
  });

  it("closed → 'Closed at £0 · date', no button, the owed-back line stays", () => {
    const m = buildBalanceModel(approvedView({ duePence: 0, owedBackPence: 15_000, chargeState: "closed", closedAt: "2027-02-16T09:00:00.000Z", paidAt: "2027-02-16T09:00:00.000Z" }), AFTER_DUE);
    expect(m.status).toBe("Closed at £0 · 16 Feb 2027");
    expect(m.action).toBeNull();
    expect(m.owedBack?.text).toBe("£150.00 owed back — refund by hand");
  });

  it("a later nanny placed after confirmation → 'First week not covered — Sophie Taylor was confirmed on 15 Feb 2027'", () => {
    const m = buildBalanceModel(approvedView({}, { currentPlacementId: P2 }), AFTER_DUE);
    expect(m.notes).toContain("First week not covered — Sophie Taylor was confirmed on 15 Feb 2027");
  });

  it("no estimate note once approved", () => {
    const m = buildBalanceModel(approvedView({ estimateSentAt: null }), AFTER_DUE);
    expect(m.notes).not.toContain("No estimate email was sent.");
  });
});

describe("buildBalanceModel — the Stripe check's answer", () => {
  it.each([
    ["error", "Couldn't check Stripe just now — this may be behind. Reload to try again."],
    ["released", "A charge that never reached Stripe was released."],
  ] as const)("%s → a note", (check, note) => {
    expect(buildBalanceModel(approvedView({}, {}), AFTER_DUE).notes).not.toContain(note);
    const m = buildBalanceModel({ ...approvedView(), check }, AFTER_DUE);
    expect(m.notes).toContain(note);
  });
});

describe("balanceMessage and resultNotice", () => {
  it.each([
    ["try_again", "Could not start the charge — try again"],
    ["in_flight", "A charge is already running."],
    ["approved", "The bill is approved — its lines are locked."],
    ["invoice_found", "The first-week invoice is in — use Edit hours, with a reason."],
    ["not_admin", "Only an admin can do this."],
    ["code_changed", "Another send got there first, so this email's link won't work — press Resend link."],
    ["not_counted", "The link was emailed, but not counted — reload."],
    ["something_new", "Something went wrong — try again."],
  ])("%s → %s", (code, words) => {
    expect(balanceMessage(code)).toBe(words);
  });

  it("a refusal → its message; a plain ok → nothing", () => {
    expect(resultNotice({ ok: false, error: "in_flight" })).toBe("A charge is already running.");
    expect(resultNotice({ ok: true })).toBeNull();
    expect(resultNotice({ ok: true, status: "paid", pence: 79_000 })).toBeNull();
    expect(resultNotice({ ok: true, status: "sent", count: 1 })).toBeNull();
  });

  it("approved without the email → says so", () => {
    expect(resultNotice({ ok: true, email: "sent" })).toBeNull();
    expect(resultNotice({ ok: true, email: "no_email" })).toBe("Approved. The bill email didn't go: she has no usable email address.");
    expect(resultNotice({ ok: true, email: "failed" })).toBe("Approved. The bill email didn't go — check the bill and email her.");
  });

  it("a failed charge whose email didn't go, processing, and an intent already paid", () => {
    expect(resultNotice({ ok: true, status: "failed", reason: "card_declined", email: "sent" })).toBeNull();
    expect(resultNotice({ ok: true, status: "failed", reason: "card_declined", email: "email_failed" })).toBe("The charge failed and the payment link email didn't go — use Email payment link.");
    expect(resultNotice({ ok: true, status: "processing" })).toBe("Stripe is still working on it — reload in a minute.");
    expect(resultNotice({ ok: true, status: "paid" })).toBeNull();
  });
});
