/**
 * `FamilyMoneyPanel` (plan 08 row `FamilyMoneyPanel.tsx`; brief 08 §0.3–§0.5, §0.7, §0.9–§0.10; §5d): the family
 * panel under Find. Stored figures only, each part shown or failed on its own; amber marks only what BAI still has
 * to do; a failed read is red and never a zero figure. BB-wave2-231126/b08, 2026-12-18.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { FamilyMoney } from "@/lib/guarantees/money";
import type { FamilyPanel } from "@/lib/guarantees/read-panel";
import type { GuaranteeFamily } from "./actions";
import { FamilyMoneyPanel } from "./FamilyMoneyPanel";

const OLIVIA = "b0800000-0000-4000-8000-000000000211";
const FEB_3 = "2027-02-03T10:00:00.000Z";
const FEB_8 = "2027-02-08T00:00:00.000Z";
const FEB_15 = "2027-02-15T11:00:00.000Z";
const FEB_20 = "2027-02-20T09:00:00.000Z";
const MAR_1 = "2027-03-01T12:00:00.000Z";
const MAR_10 = "2027-03-10T00:00:00.000Z";
const DEPOSIT_HREF = "https://dashboard.stripe.com/test/payments/pi_3DepositOlivia";
const BALANCE_HREF = "https://dashboard.stripe.com/test/payments/pi_3BalanceOlivia";

const FAMILY: GuaranteeFamily = {
  parentUserId: OLIVIA, name: "Olivia Hartley", email: "olivia@example.test", placedAt: FEB_8,
  satisfactionWindowEndsAt: MAR_10, g2Window: "open", recorded: [],
};

const money = (over: Partial<FamilyMoney> = {}): FamilyMoney => ({
  parentUserId: OLIVIA, hasPlan: true, isDfy: true,
  deposit: { status: "paid", pence: 15_000, paidAt: FEB_3, method: "card" },
  balance: { status: "paid", pence: 79_000, paidAt: FEB_15 },
  refundedPence: 0, feeActuallyPaidPence: 94_000, owedBack: null, depositRefund: null,
  confirmed: { placementId: "b0800000-0000-4000-8000-000000000501", approvedAt: FEB_15 },
  currentPlacementId: "b0800000-0000-4000-8000-000000000501", windowEndsAt: MAR_10,
  paymentIds: { deposit: "pi_3DepositOlivia", balance: "pi_3BalanceOlivia" }, refunds: [],
  ...over,
});

const panel = (over: Partial<FamilyPanel> = {}): FamilyPanel => ({
  parentUserId: OLIVIA,
  money: { ok: true, value: money() },
  links: { mode: "test", deposit: DEPOSIT_HREF, balance: BALANCE_HREF },
  month: { ok: true, value: { status: "open", startAt: FEB_8, endsAt: MAR_10 } },
  confirmed: { ok: true, value: { nannyName: "Sophie Taylor", approvedAt: FEB_15 } },
  access: { ok: true, value: true },
  evidence: { ok: true, value: { nannyName: "Sophie Taylor", latest: { weekStart: "2027-02-22", hours: 30 } } },
  moneyBack: { ok: true, value: null },
  ...over,
});

afterEach(cleanup);

const show = (p: FamilyPanel = panel(), family: GuaranteeFamily = FAMILY) => render(<FamilyMoneyPanel family={family} panel={p} />);
const box = () => within(screen.getByRole("region", { name: "The family's payments and guarantee" }));
const amber = () => [...document.querySelectorAll(".text-amber-700")].map((n) => n.textContent);
const red = () => [...document.querySelectorAll(".text-red-700")].map((n) => n.textContent);

describe("FamilyMoneyPanel — Olivia (brief §0.3)", () => {
  it("shows who it is, the money, the nanny, the month, access, the invoices and once per family", () => {
    show();
    const b = box();
    for (const text of [
      "Olivia Hartley", "olivia@example.test",
      "Deposit £150.00 paid 3 Feb 2027", "Balance £790.00 paid 15 Feb 2027", "Refunded so far £0.00",
      "Confirmed nanny: Sophie Taylor · 15 Feb 2027", "A later nanny's first week is not covered.",
      "Guarantee month: 8 Feb 2027 – 10 Mar 2027 (open)", "30 days from the chosen nanny's first day.",
      "App access: on", "A refund does not change it.",
      "Sophie Taylor's invoices: the last one is for w/c 22 Feb 2027, 30 h",
      "Money back can be recorded once per family.",
    ]) {
      expect(b.getByText(text)).toBeTruthy();
    }
    expect(b.getByText("Fee actually paid £940.00").tagName).toBe("STRONG");
    expect(amber()).toEqual([]);
    expect(red()).toEqual([]);
  });

  it("links each payment to Stripe, in a new tab, built on the server", () => {
    show();
    const deposit = screen.getByRole("link", { name: "Open the deposit payment in Stripe" });
    const balance = screen.getByRole("link", { name: "Open the balance payment in Stripe" });
    expect(deposit.getAttribute("href")).toBe(DEPOSIT_HREF);
    expect(balance.getAttribute("href")).toBe(BALANCE_HREF);
    for (const link of [deposit, balance]) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(screen.queryByText("Stripe links are off: the payment mode is not set.")).toBeNull();
  });

  it("money back already recorded: the date and the refund state", () => {
    show(panel({
      moneyBack: {
        ok: true,
        value: { id: "b0800000-0000-4000-8000-000000000701", amountPence: 94_000, recordedAt: MAR_1, refund: { refundedPence: 15_000, stillToRefundPence: 79_000, latestAt: MAR_1, sources: ["stripe"] } },
      },
    }));
    expect(screen.getByText("Money back was recorded on 1 Mar 2027. It is once per family.")).toBeTruthy();
    expect(screen.getByText("Refunded £150.00 (from Stripe) · 1 Mar 2027")).toBeTruthy();
    expect(amber()).toEqual(["£790.00 still to refund"]);
  });

  it("money back recorded, nothing refunded yet", () => {
    show(panel({ moneyBack: { ok: true, value: { id: "b0800000-0000-4000-8000-000000000701", amountPence: 94_000, recordedAt: MAR_1, refund: { refundedPence: 0, stillToRefundPence: 94_000, latestAt: null, sources: [] } } } }));
    expect(screen.getByText("Not refunded yet")).toBeTruthy();
  });
});

describe("FamilyMoneyPanel — other families (brief §3 states)", () => {
  it("deposit only: no balance, no nanny confirmed, the month not started", () => {
    show(panel({
      money: { ok: true, value: money({ balance: { status: "not_paid" }, feeActuallyPaidPence: 15_000, confirmed: null, paymentIds: { deposit: "pi_3DepositOlivia", balance: null } }) },
      links: { mode: "test", deposit: DEPOSIT_HREF, balance: null },
      month: { ok: true, value: { status: "not_started" } },
      confirmed: { ok: true, value: null },
      evidence: { ok: true, value: null },
    }));
    for (const text of ["Balance not paid yet", "Fee actually paid £150.00", "No nanny confirmed yet.", "Guarantee month: not started"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.queryByText("A later nanny's first week is not covered.")).toBeNull();
    expect(screen.queryByRole("link", { name: "Open the balance payment in Stripe" })).toBeNull();
    expect(screen.queryByText(/invoices/)).toBeNull();
  });

  it("nothing paid yet: £0.00 paid, no links", () => {
    show(panel({
      money: { ok: true, value: money({ deposit: { status: "not_paid" }, balance: { status: "not_paid" }, feeActuallyPaidPence: 0, confirmed: null, paymentIds: { deposit: null, balance: null } }) },
      links: { mode: "test", deposit: null, balance: null },
    }));
    expect(screen.getByText("Deposit not paid")).toBeTruthy();
    expect(screen.getByText("Fee actually paid £0.00")).toBeTruthy();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("bill closed at nothing", () => {
    show(panel({ money: { ok: true, value: money({ balance: { status: "closed", pence: 0, closedAt: FEB_15 }, feeActuallyPaidPence: 15_000 }) } }));
    expect(screen.getByText("Balance £0.00 — bill closed 15 Feb 2027")).toBeTruthy();
    expect(screen.getByText("Fee actually paid £150.00")).toBeTruthy();
  });

  it("owed back: amber while open with the deposit link; plain once refunded", () => {
    show(panel({ money: { ok: true, value: money({ owedBack: { pence: 15_000, refundedAt: null } }) } }));
    expect(amber()).toEqual(["£150.00 owed back — refund by hand"]);
    expect(screen.getByRole("link", { name: "Open the deposit payment in Stripe" })).toBeTruthy();
    cleanup();
    show(panel({ money: { ok: true, value: money({ owedBack: { pence: 15_000, refundedAt: FEB_20 } }) } }));
    expect(screen.getByText("£150.00 owed back — refunded 20 Feb 2027")).toBeTruthy();
    expect(amber()).toEqual([]);
  });

  it("deposit refunded by card: the amount and the stamp's date", () => {
    show(panel({
      money: { ok: true, value: money({ balance: { status: "not_paid" }, refundedPence: 15_000, feeActuallyPaidPence: 0, depositRefund: { pence: 15_000, at: FEB_20 }, confirmed: null }) },
    }));
    expect(screen.getByText("Deposit refunded £150.00 · 20 Feb 2027")).toBeTruthy();
    expect(screen.getByText("Refunded so far £150.00")).toBeTruthy();
  });

  it("deposit paid by bank transfer: the bank line and the family's page, no Stripe link", () => {
    show(panel({
      money: { ok: true, value: money({ deposit: { status: "paid", pence: 15_000, paidAt: FEB_3, method: "bank_transfer" }, balance: { status: "not_paid" }, feeActuallyPaidPence: 15_000, paymentIds: { deposit: null, balance: null } }) },
      links: { mode: "test", deposit: null, balance: null },
    }));
    expect(screen.getByText("Deposit £150.00 paid by bank transfer 3 Feb 2027")).toBeTruthy();
    expect(screen.getByText("Paid by bank transfer — refund by bank transfer, then record it on the family's page")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the family's page" }).getAttribute("href")).toBe(`/admin/users/${OLIVIA}/subscription`);
    expect(screen.queryByRole("link", { name: /in Stripe/ })).toBeNull();
  });

  it("deposit refunded by bank transfer", () => {
    show(panel({
      money: { ok: true, value: money({ deposit: { status: "paid", pence: 15_000, paidAt: FEB_3, method: "bank_transfer" }, balance: { status: "not_paid" }, refundedPence: 15_000, feeActuallyPaidPence: 0, depositRefund: { pence: 15_000, at: FEB_20 }, paymentIds: { deposit: null, balance: null } }) },
      links: { mode: "test", deposit: null, balance: null },
    }));
    expect(screen.getByText("Deposit refunded £150.00 · 20 Feb 2027")).toBeTruthy();
  });

  it("partly refunded money back shows amber still to refund", () => {
    show(panel({
      money: { ok: true, value: money({ refundedPence: 15_000, feeActuallyPaidPence: 79_000 }) },
      moneyBack: { ok: true, value: { id: "b0800000-0000-4000-8000-000000000701", amountPence: 94_000, recordedAt: MAR_1, refund: { refundedPence: 15_000, stillToRefundPence: 79_000, latestAt: MAR_1, sources: ["stripe"] } } },
    }));
    expect(screen.getByText("Refunded so far £150.00")).toBeTruthy();
    expect(amber()).toEqual(["£790.00 still to refund"]);
  });

  it("not done-for-you: amber, still recordable", () => {
    show(panel({ money: { ok: true, value: money({ isDfy: false }) } }));
    expect(amber()).toEqual(["This account has no done-for-you plan. You can still record money back."]);
  });

  it("the month closed: amber, still recordable", () => {
    show(panel({ month: { ok: true, value: { status: "closed", startAt: FEB_8, endsAt: MAR_10 } } }));
    expect(screen.getByText("Guarantee month: 8 Feb 2027 – 10 Mar 2027 (closed)")).toBeTruthy();
    expect(amber()).toEqual(["Closed on 10 Mar 2027. You can still record a choice."]);
  });

  it("app access off", () => {
    show(panel({ access: { ok: true, value: false } }));
    expect(screen.getByText("App access: off")).toBeTruthy();
    expect(screen.queryByText("A refund does not change it.")).toBeNull();
  });

  it("payment mode unset: one line, no Stripe link", () => {
    show(panel({ links: { mode: null, deposit: null, balance: null } }));
    expect(screen.getByText("Stripe links are off: the payment mode is not set.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /in Stripe/ })).toBeNull();
  });
});

describe("FamilyMoneyPanel — read failures (R11)", () => {
  it("money not read: red, never a zero figure, and money back needs the payments", () => {
    show(panel({ money: { ok: false }, links: { mode: "test", deposit: null, balance: null }, month: { ok: false }, confirmed: { ok: false }, evidence: { ok: false } }));
    expect(red()).toEqual(["Could not read payments — try again"]);
    expect(screen.getByText('Money back needs the payments. You can still record "we keep looking".')).toBeTruthy();
    expect(screen.queryByText(/£/)).toBeNull();
    expect(screen.queryByText(/Fee actually paid/)).toBeNull();
    expect(screen.getByText("Couldn't read the invoices")).toBeTruthy();
    expect(screen.getByText("App access: on")).toBeTruthy();
  });

  it("the placements not read: red once, the money still shown", () => {
    show(panel({ month: { ok: false }, confirmed: { ok: false } }));
    expect(red()).toEqual(["Could not read payments — try again"]);
    expect(screen.getByText("Fee actually paid £940.00")).toBeTruthy();
    expect(screen.queryByText(/Guarantee month/)).toBeNull();
    expect(screen.queryByText(/Confirmed nanny|No nanny confirmed/)).toBeNull();
    expect(screen.queryByText(/Money back needs the payments/)).toBeNull();
  });

  it("only the invoices not read: their own line, nothing red", () => {
    show(panel({ evidence: { ok: false } }));
    expect(screen.getByText("Couldn't read the invoices")).toBeTruthy();
    expect(red()).toEqual([]);
  });

  it("access or the money-back row not read: red, and neither line guessed", () => {
    show(panel({ access: { ok: false }, moneyBack: { ok: false } }));
    expect(red()).toEqual(["Could not read payments — try again"]);
    expect(screen.queryByText(/App access/)).toBeNull();
    expect(screen.queryByText(/once per family/)).toBeNull();
  });
});
