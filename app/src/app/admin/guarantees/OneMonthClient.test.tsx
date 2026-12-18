/**
 * `OneMonthClient` (plan 08 row `OneMonthClient.tsx`; brief 08 §0.1, §0.4, §0.6, §3 Admin; wording §5d "Form"), the
 * actions mocked:
 * - today's grid: the form on the left; the ledger and the Placement Guarantee lines on the right;
 * - Find → the family panel; exactly two choices, no G4 note;
 * - money back pre-fills "Refund to issue" with the fee actually paid (BAI may change it); "we keep looking" hides
 *   the amount and sends "0"; money back is unavailable when the payments could not be read;
 * - Record → `recordGuarantee`, "Recorded.", the list refreshed and the family found again;
 * - refusals in the one-month wording.
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({ find: vi.fn(), record: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }));
vi.mock("./one-month-actions", () => ({ findOneMonthFamily: h.find }));
vi.mock("./actions", () => ({ recordGuarantee: h.record }));

import type { FamilyMoney } from "@/lib/guarantees/money";
import type { FamilyPanel } from "@/lib/guarantees/read-panel";
import type { GuaranteeFamily } from "./actions";
import { OneMonthClient } from "./OneMonthClient";

const OLIVIA = "b0800000-0000-4000-8000-000000000211";
const EMAIL = "olivia@example.test";
const MAR_10 = "2027-03-10T00:00:00.000Z";
const FAMILY: GuaranteeFamily = {
  parentUserId: OLIVIA, name: "Olivia Hartley", email: EMAIL, placedAt: "2027-02-08T00:00:00.000Z",
  satisfactionWindowEndsAt: MAR_10, g2Window: "open", recorded: [],
};
const MONEY = {
  parentUserId: OLIVIA, hasPlan: true, isDfy: true,
  deposit: { status: "paid", pence: 15_000, paidAt: "2027-02-03T10:00:00.000Z", method: "card" },
  balance: { status: "paid", pence: 79_000, paidAt: "2027-02-15T11:00:00.000Z" },
  refundedPence: 0, feeActuallyPaidPence: 94_000, owedBack: null, depositRefund: null, confirmed: null,
  currentPlacementId: null, windowEndsAt: MAR_10, paymentIds: { deposit: null, balance: null }, refunds: [],
} as FamilyMoney;
const panel = (over: Partial<FamilyPanel> = {}): FamilyPanel => ({
  parentUserId: OLIVIA, money: { ok: true, value: MONEY }, links: { mode: "test", deposit: null, balance: null },
  month: { ok: true, value: { status: "open", startAt: "2027-02-08T00:00:00.000Z", endsAt: MAR_10 } },
  confirmed: { ok: true, value: null }, access: { ok: true, value: true }, evidence: { ok: true, value: null },
  moneyBack: { ok: true, value: null }, ...over,
});

beforeEach(() => {
  h.find.mockReset().mockResolvedValue({ ok: true, family: FAMILY, panel: panel() });
  h.record.mockReset().mockResolvedValue({ ok: true, id: "b0800000-0000-4000-8000-000000000701" });
  h.refresh.mockReset();
});
afterEach(cleanup);

const show = () =>
  render(<OneMonthClient rows={[]} refunds={{}} goodwill={{ status: "ok", truncated: false, entries: [] }} goodwillLimit={500} />);

async function findOlivia() {
  const user = userEvent.setup();
  show();
  await user.type(screen.getByLabelText("Family email"), EMAIL);
  await user.click(screen.getByRole("button", { name: "Find" }));
  await screen.findByText("Fee actually paid £940.00");
  return user;
}

const choices = () => within(screen.getByRole("group", { name: "The family's choice" })).getAllByRole("radio");
const MONEY_BACK = "One-month guarantee: money back — refund of the fee paid; the family keeps the app";
const KEEP_LOOKING = "We keep looking — we keep working with you";

describe("OneMonthClient — the page", () => {
  it("shows the form, the ledger and the Placement Guarantee lines", () => {
    show();
    expect(screen.getByRole("heading", { name: "Record a guarantee" })).toBeTruthy();
    expect(screen.getByText("No guarantees recorded yet.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Placement Guarantee lines" })).toBeTruthy();
  });

  it("nothing can be chosen or recorded before Find", () => {
    show();
    for (const radio of choices()) expect((radio as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Record" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("OneMonthClient — find and choose", () => {
  it("Find reads the family by the typed email and shows the panel", async () => {
    await findOlivia();
    expect(h.find).toHaveBeenCalledWith(EMAIL);
    expect(screen.getByRole("region", { name: "The family's payments and guarantee" })).toBeTruthy();
  });

  it("offers exactly the two choices, and no retired promise or G4 note", async () => {
    await findOlivia();
    expect(choices()).toHaveLength(2);
    expect(screen.getByLabelText(MONEY_BACK)).toBeTruthy();
    expect(screen.getByLabelText(KEEP_LOOKING)).toBeTruthy();
    const form = screen.getByRole("heading", { name: "Record a guarantee" }).closest("div") as HTMLElement;
    expect(form.textContent).not.toMatch(/G1|G3|G4|Offered after/);
  });

  it("money back pre-fills the refund with the fee actually paid; we keep looking hides it", async () => {
    const user = await findOlivia();
    expect(screen.queryByLabelText("Refund to issue (£)")).toBeNull();
    await user.click(screen.getByLabelText(MONEY_BACK));
    expect((screen.getByLabelText("Refund to issue (£)") as HTMLInputElement).value).toBe("940.00");
    expect(screen.getByText("Pre-filled with the fee actually paid. Refund it in Stripe — this only records it.")).toBeTruthy();
    await user.click(screen.getByLabelText(KEEP_LOOKING));
    expect(screen.queryByLabelText("Refund to issue (£)")).toBeNull();
  });

  it("shows the condition's hint", async () => {
    await findOlivia();
    expect(screen.getByLabelText("Condition met")).toBeTruthy();
    expect(screen.getByText("For information only. Claims are accepted either way.")).toBeTruthy();
  });

  it("payments not read: money back cannot be chosen, we keep looking can", async () => {
    h.find.mockResolvedValueOnce({ ok: true, family: FAMILY, panel: panel({ money: { ok: false } }) });
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText("Family email"), EMAIL);
    await user.click(screen.getByRole("button", { name: "Find" }));
    await screen.findByText("Could not read payments — try again");
    expect((screen.getByLabelText(MONEY_BACK) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText(KEEP_LOOKING) as HTMLInputElement).disabled).toBe(false);
  });

  it.each([
    ["not_found", "No account with that email."],
    ["not_a_family", "That account is not a parent."],
    ["one_month_guarantee_disabled", "This screen has changed. Reload the page."],
  ])("a lookup refusal (%s) in words, and no panel", async (error, text) => {
    h.find.mockResolvedValueOnce({ ok: false, error });
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText("Family email"), EMAIL);
    await user.click(screen.getByRole("button", { name: "Find" }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "The family's payments and guarantee" })).toBeNull();
  });
});

describe("OneMonthClient — record", () => {
  it("money back: records the pre-filled refund, then refreshes the list and finds the family again", async () => {
    const user = await findOlivia();
    await user.click(screen.getByLabelText(MONEY_BACK));
    await user.type(screen.getByLabelText("Outcome — what was done"), "Refund to be issued in Stripe");
    await user.type(screen.getByLabelText("Notes"), "Not the right fit");
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(await screen.findByText("Recorded.")).toBeTruthy();
    expect(h.record).toHaveBeenCalledWith({
      parentUserId: OLIVIA, promise: "G2", conditionMet: true, outcome: "Refund to be issued in Stripe", paidOutPounds: "940.00", notes: "Not the right fit",
    });
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(h.find).toHaveBeenCalledTimes(2));
    expect(h.find).toHaveBeenLastCalledWith(EMAIL);
  });

  it("BAI may change the pre-filled refund", async () => {
    const user = await findOlivia();
    await user.click(screen.getByLabelText(MONEY_BACK));
    const refund = screen.getByLabelText("Refund to issue (£)");
    await user.clear(refund);
    await user.type(refund, "790.00");
    await user.type(screen.getByLabelText("Outcome — what was done"), "Part refund");
    await user.click(screen.getByRole("button", { name: "Record" }));
    await screen.findByText("Recorded.");
    expect(h.record.mock.calls[0][0]).toMatchObject({ promise: "G2", paidOutPounds: "790.00" });
  });

  it("we keep looking: sends 0, whatever was typed before", async () => {
    const user = await findOlivia();
    await user.click(screen.getByLabelText(MONEY_BACK));
    await user.click(screen.getByLabelText(KEEP_LOOKING));
    await user.click(screen.getByLabelText("Condition met"));
    await user.type(screen.getByLabelText("Outcome — what was done"), "Second shortlist sent");
    await user.click(screen.getByRole("button", { name: "Record" }));
    await screen.findByText("Recorded.");
    expect(h.record.mock.calls[0][0]).toMatchObject({ promise: "G5", conditionMet: false, paidOutPounds: "0", notes: "" });
  });

  it("no choice made: the action says pick one", async () => {
    h.record.mockResolvedValueOnce({ ok: false, error: "invalid_promise" });
    const user = await findOlivia();
    await user.type(screen.getByLabelText("Outcome — what was done"), "x");
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(await screen.findByText("Pick the family's choice.")).toBeTruthy();
    expect(h.record.mock.calls[0][0]).toMatchObject({ promise: "" });
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ["already_recorded", "This promise is already recorded for this family. Money back is once per family."],
    ["promise_retired", "That promise is retired. Choose money back or we keep looking."],
    ["invalid_amount", "Enter the refund in pounds and pence (0 if nothing)."],
  ])("a record refusal (%s) in words, nothing refreshed", async (error, text) => {
    h.record.mockResolvedValueOnce({ ok: false, error });
    const user = await findOlivia();
    await user.click(screen.getByLabelText(MONEY_BACK));
    await user.type(screen.getByLabelText("Outcome — what was done"), "x");
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(h.refresh).not.toHaveBeenCalled();
    expect(h.find).toHaveBeenCalledTimes(1);
  });

  it("recorded, but the family cannot be found again: both said, and no stale panel", async () => {
    const user = await findOlivia();
    h.find.mockResolvedValueOnce({ ok: false, error: "lookup_failed" });
    await user.click(screen.getByLabelText(KEEP_LOOKING));
    await user.type(screen.getByLabelText("Outcome — what was done"), "Second shortlist sent");
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(await screen.findByText("Lookup failed — try again.")).toBeTruthy();
    expect(screen.getByText("Recorded.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "The family's payments and guarantee" })).toBeNull();
  });
});
