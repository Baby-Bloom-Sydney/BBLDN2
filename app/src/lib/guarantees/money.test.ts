/**
 * The family's money, pure (plan 08 R3–R7, R9; brief 08 §0.3, §0.5, §0.9, §0.10, §5). One case table, Olivia first:
 * a £150.00 deposit on 3 Feb 2027, a £790.00 balance on 15 Feb, so £940.00 actually paid.
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { describe, expect, it } from "vitest";
import { familyMoney, g2RefundState, matchRefunds, type MoneyRow, type RefundRecord } from "./money";

const PARENT = "11111111-1111-4111-8111-111111111111";
const DEP_PI = "pi_DepositOlivia1";
const BILL_PI = "pi_BalanceOlivia1";

const OLIVIA: MoneyRow = {
  parentUserId: PARENT,
  familyType: "dfy",
  depositPence: 15000,
  depositPaidAt: "2027-02-03T10:00:00.000Z",
  depositRefundedAt: null,
  depositMethod: "card",
  depositPaymentId: DEP_PI,
  balancePence: 79000,
  billPaidAt: "2027-02-15T12:00:00.000Z",
  billChargeState: "paid",
  billPaymentId: BILL_PI,
  billApprovedAt: "2027-02-15T11:00:00.000Z",
  billConfirmedPlacementId: "22222222-2222-4222-8222-222222222222",
  billOwedBackPence: 0,
  placementId: "22222222-2222-4222-8222-222222222222",
  windowEndsAt: "2027-03-10T00:00:00.000Z",
};

const stripeRefund = (pence: number, at: string, pi: string | null): RefundRecord => ({
  pence, processedAt: at, paymentIntentId: pi, source: "stripe_dashboard",
});
const bankRefund = (pence: number, at: string): RefundRecord => ({ pence, processedAt: at, paymentIntentId: null, source: "bank_transfer" });

describe("familyMoney — the case table", () => {
  it("Olivia: deposit + balance = £940.00 actually paid, nothing refunded", () => {
    const m = familyMoney(PARENT, OLIVIA, [])!;
    expect(m.deposit).toEqual({ status: "paid", pence: 15000, paidAt: OLIVIA.depositPaidAt, method: "card" });
    expect(m.balance).toEqual({ status: "paid", pence: 79000, paidAt: OLIVIA.billPaidAt });
    expect(m.refundedPence).toBe(0);
    expect(m.feeActuallyPaidPence).toBe(94000);
    expect(m.isDfy).toBe(true);
    expect(m.hasPlan).toBe(true);
    expect(m.confirmed).toEqual({ placementId: OLIVIA.billConfirmedPlacementId, approvedAt: OLIVIA.billApprovedAt });
    expect(m.owedBack).toBeNull();
    expect(m.depositRefund).toBeNull();
    expect(m.paymentIds).toEqual({ deposit: DEP_PI, balance: BILL_PI });
    expect(m.currentPlacementId).toBe(OLIVIA.placementId);
    expect(m.windowEndsAt).toBe(OLIVIA.windowEndsAt);
  });

  it("no row at all: no plan, nothing paid, £0.00", () => {
    const m = familyMoney(PARENT, null, [])!;
    expect(m).toMatchObject({ hasPlan: false, isDfy: false, refundedPence: 0, feeActuallyPaidPence: 0, confirmed: null });
    expect(m.deposit).toEqual({ status: "not_paid" });
    expect(m.balance).toEqual({ status: "not_paid" });
    expect(m.paymentIds).toEqual({ deposit: null, balance: null });
  });

  it("nothing paid yet on a plan row: £0.00", () => {
    const row: MoneyRow = {
      ...OLIVIA, depositPence: null, depositPaidAt: null, depositMethod: null, depositPaymentId: null, balancePence: null,
      billPaidAt: null, billChargeState: null, billPaymentId: null, billApprovedAt: null, billConfirmedPlacementId: null,
      billOwedBackPence: null, placementId: null, windowEndsAt: null,
    };
    const m = familyMoney(PARENT, row, [])!;
    expect(m.deposit).toEqual({ status: "not_paid" });
    expect(m.balance).toEqual({ status: "not_paid" });
    expect(m.feeActuallyPaidPence).toBe(0);
    expect(m.confirmed).toBeNull();
  });

  it("deposit only (placed, bill not paid): £150.00", () => {
    const row: MoneyRow = { ...OLIVIA, balancePence: null, billPaidAt: null, billChargeState: null, billPaymentId: null, billApprovedAt: null, billConfirmedPlacementId: null };
    const m = familyMoney(PARENT, row, [])!;
    expect(m.balance).toEqual({ status: "not_paid" });
    expect(m.feeActuallyPaidPence).toBe(15000);
    expect(m.confirmed).toBeNull();
  });

  it("a deposit paid by bank transfer has its method and no payment id", () => {
    const row: MoneyRow = { ...OLIVIA, depositMethod: "bank_transfer", depositPaymentId: null };
    const m = familyMoney(PARENT, row, [])!;
    expect(m.deposit).toMatchObject({ status: "paid", method: "bank_transfer" });
    expect(m.paymentIds.deposit).toBeNull();
  });

  it("bill closed at £0: the balance is closed, £150.00 paid", () => {
    const row: MoneyRow = { ...OLIVIA, balancePence: 0, billChargeState: "closed", billPaymentId: null };
    const m = familyMoney(PARENT, row, [])!;
    expect(m.balance).toEqual({ status: "closed", pence: 0, closedAt: OLIVIA.billPaidAt });
    expect(m.feeActuallyPaidPence).toBe(15000);
  });

  it("owed back £150.00: open, then refunded once matched refunds since approval reach it", () => {
    const row: MoneyRow = { ...OLIVIA, balancePence: 0, billChargeState: "closed", billPaymentId: null, billOwedBackPence: 15000 };
    expect(familyMoney(PARENT, row, [])!.owedBack).toEqual({ pence: 15000, refundedAt: null });
    const before = stripeRefund(5000, "2027-02-10T09:00:00.000Z", DEP_PI);
    expect(familyMoney(PARENT, row, [before])!.owedBack).toEqual({ pence: 15000, refundedAt: null });
    const part = stripeRefund(10000, "2027-02-18T09:00:00.000Z", DEP_PI);
    expect(familyMoney(PARENT, row, [before, part])!.owedBack).toEqual({ pence: 15000, refundedAt: null });
    const rest = stripeRefund(5000, "2027-02-20T09:00:00.000Z", DEP_PI);
    const later = stripeRefund(1000, "2027-02-25T09:00:00.000Z", DEP_PI);
    expect(familyMoney(PARENT, row, [later, rest, before, part])!.owedBack).toEqual({ pence: 15000, refundedAt: rest.processedAt });
  });

  it("deposit refunded by card: amount from the matched refunds, date from the stamp", () => {
    const row: MoneyRow = { ...OLIVIA, depositRefundedAt: "2027-02-20T09:00:05.000Z" };
    const m = familyMoney(PARENT, row, [stripeRefund(15000, "2027-02-20T09:00:00.000Z", DEP_PI)])!;
    expect(m.depositRefund).toEqual({ pence: 15000, at: "2027-02-20T09:00:05.000Z" });
    expect(m.refundedPence).toBe(15000);
    expect(m.feeActuallyPaidPence).toBe(79000);
  });

  it("deposit refunded by bank transfer: 03's row (source bank_transfer, no payment id) counts as the deposit's", () => {
    const row: MoneyRow = { ...OLIVIA, depositMethod: "bank_transfer", depositPaymentId: null, depositRefundedAt: "2027-02-20T09:00:00.000Z" };
    const m = familyMoney(PARENT, row, [bankRefund(15000, "2027-02-20T09:00:00.000Z")])!;
    expect(m.depositRefund).toEqual({ pence: 15000, at: "2027-02-20T09:00:00.000Z" });
    expect(m.refunds).toEqual([{ pence: 15000, processedAt: "2027-02-20T09:00:00.000Z", payment: "deposit", source: "bank_transfer" }]);
  });

  it("a bank-transfer row is ignored when the deposit was paid by card", () => {
    expect(familyMoney(PARENT, OLIVIA, [bankRefund(15000, "2027-02-20T09:00:00.000Z")])!.refundedPence).toBe(0);
  });

  it("a partial refund of the balance comes off once", () => {
    const m = familyMoney(PARENT, OLIVIA, [stripeRefund(20000, "2027-03-01T10:00:00.000Z", BILL_PI)])!;
    expect(m.refundedPence).toBe(20000);
    expect(m.feeActuallyPaidPence).toBe(74000);
  });

  it("a duplicate-deposit refund and a refund on another payment are both ignored", () => {
    const m = familyMoney(PARENT, OLIVIA, [
      stripeRefund(15000, "2027-02-04T10:00:00.000Z", "pi_DuplicateDeposit"),
      stripeRefund(3000, "2027-02-05T10:00:00.000Z", "pi_OldSubscription"),
      stripeRefund(3000, "2027-02-05T10:00:00.000Z", null),
    ])!;
    expect(m.refundedPence).toBe(0);
    expect(m.refunds).toEqual([]);
    expect(m.feeActuallyPaidPence).toBe(94000);
  });

  it("fee actually paid never goes below £0.00", () => {
    const m = familyMoney(PARENT, OLIVIA, [stripeRefund(79000, "2027-03-01T10:00:00.000Z", BILL_PI), stripeRefund(20000, "2027-03-01T10:00:00.000Z", DEP_PI)])!;
    expect(m.refundedPence).toBe(99000);
    expect(m.feeActuallyPaidPence).toBe(0);
  });

  it("not done-for-you: isDfy false, the money still read", () => {
    expect(familyMoney(PARENT, { ...OLIVIA, familyType: "self_serve" }, [])!.isDfy).toBe(false);
  });

  it("fails closed (null) on an odd record: a paid deposit or balance with no amount, a matched refund with none", () => {
    expect(familyMoney(PARENT, { ...OLIVIA, depositPence: null }, [])).toBeNull();
    expect(familyMoney(PARENT, { ...OLIVIA, balancePence: null }, [])).toBeNull();
    expect(familyMoney(PARENT, OLIVIA, [{ pence: null, processedAt: "2027-03-01T10:00:00.000Z", paymentIntentId: BILL_PI, source: "stripe_dashboard" }])).toBeNull();
  });

  it("an unmatched refund with no amount is ignored, not a failure", () => {
    const m = familyMoney(PARENT, OLIVIA, [{ pence: null, processedAt: "2027-03-01T10:00:00.000Z", paymentIntentId: "pi_Other", source: null }]);
    expect(m?.refundedPence).toBe(0);
  });

  it("returns frozen data", () => {
    const m = familyMoney(PARENT, OLIVIA, [stripeRefund(15000, "2027-02-20T09:00:00.000Z", DEP_PI)])!;
    expect(Object.isFrozen(m)).toBe(true);
    expect(Object.isFrozen(m.refunds)).toBe(true);
  });
});

describe("matchRefunds", () => {
  it("keeps matched refunds in time order, each tagged by payment and source", () => {
    const a = stripeRefund(15000, "2027-03-02T10:00:00.000Z", DEP_PI);
    const b = stripeRefund(79000, "2027-03-01T10:00:00.000Z", BILL_PI);
    expect(matchRefunds(OLIVIA, [a, b])).toEqual([
      { pence: 79000, processedAt: b.processedAt, payment: "balance", source: "stripe" },
      { pence: 15000, processedAt: a.processedAt, payment: "deposit", source: "stripe" },
    ]);
  });
});

describe("g2RefundState — a money-back row's refunds (R5)", () => {
  const RECORDED = "2027-03-01T09:00:00.000Z";

  it("nothing refunded yet: all still to refund", () => {
    expect(g2RefundState(94000, RECORDED, [])).toEqual({ refundedPence: 0, stillToRefundPence: 94000, latestAt: null, sources: [] });
  });

  it("the deposit refunded after recording: £790.00 still to refund", () => {
    const m = familyMoney(PARENT, OLIVIA, [stripeRefund(15000, "2027-03-01T10:00:00.000Z", DEP_PI)])!;
    expect(g2RefundState(94000, RECORDED, m.refunds)).toEqual({
      refundedPence: 15000, stillToRefundPence: 79000, latestAt: "2027-03-01T10:00:00.000Z", sources: ["stripe"],
    });
  });

  it("both refunded: nothing left, the latest date", () => {
    const m = familyMoney(PARENT, OLIVIA, [
      stripeRefund(15000, "2027-03-01T10:00:00.000Z", DEP_PI),
      stripeRefund(79000, "2027-03-02T10:00:00.000Z", BILL_PI),
    ])!;
    expect(g2RefundState(94000, RECORDED, m.refunds)).toEqual({
      refundedPence: 94000, stillToRefundPence: 0, latestAt: "2027-03-02T10:00:00.000Z", sources: ["stripe"],
    });
  });

  it("refunds before recording are not counted again (they were already off the pre-fill)", () => {
    const m = familyMoney(PARENT, OLIVIA, [
      stripeRefund(15000, "2027-02-20T10:00:00.000Z", DEP_PI),
      stripeRefund(79000, "2027-03-02T10:00:00.000Z", BILL_PI),
    ])!;
    expect(m.feeActuallyPaidPence).toBe(0);
    expect(g2RefundState(79000, RECORDED, m.refunds)).toEqual({
      refundedPence: 79000, stillToRefundPence: 0, latestAt: "2027-03-02T10:00:00.000Z", sources: ["stripe"],
    });
  });

  it("a refund at the recording instant counts; both sources are named, Stripe first", () => {
    const row: MoneyRow = { ...OLIVIA, depositMethod: "bank_transfer", depositPaymentId: null };
    const m = familyMoney(PARENT, row, [bankRefund(15000, RECORDED), stripeRefund(79000, "2027-03-02T10:00:00.000Z", BILL_PI)])!;
    expect(g2RefundState(94000, RECORDED, m.refunds).sources).toEqual(["stripe", "bank_transfer"]);
  });

  it("more refunded than the row's amount: nothing still to refund, never negative", () => {
    const m = familyMoney(PARENT, OLIVIA, [stripeRefund(94000, "2027-03-02T10:00:00.000Z", BILL_PI)])!;
    expect(g2RefundState(15000, RECORDED, m.refunds).stillToRefundPence).toBe(0);
  });
});
