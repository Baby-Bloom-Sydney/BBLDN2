/**
 * The one-month guarantee's pure rules (brief 08 §0.1, §0.2, §4 Change; plan 08 §5 PR 08a row `one-month.ts`).
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { describe, expect, it } from "vitest";
import { poundsToPence, PROMISES, type GuaranteeRecord } from "./rules";
import { choiceLabel, isOffered, NO_PAYOUT, OFFERED, oneMonthRule, penceToPoundsInput, RETIRED } from "./one-month";

const RECORD: GuaranteeRecord = {
  parentUserId: "11111111-1111-4111-8111-111111111111",
  promise: "G2",
  conditionMet: true,
  outcome: "refunded on the call",
  paidOutPence: 94000,
  notes: null,
};

describe("the two choices", () => {
  it("offers money back (G2) and we keep looking (G5) only; G1, G3 and G4 are retired", () => {
    expect(OFFERED).toEqual(["G2", "G5"]);
    expect(RETIRED).toEqual(["G1", "G3", "G4"]);
    expect([...OFFERED, ...RETIRED].sort()).toEqual([...PROMISES]);
    expect(Object.isFrozen(OFFERED) && Object.isFrozen(RETIRED)).toBe(true);
  });

  it("isOffered answers for each promise", () => {
    expect(PROMISES.filter(isOffered)).toEqual(["G2", "G5"]);
  });

  it("labels each promise for the ledger, the retired ones marked", () => {
    expect(PROMISES.map(choiceLabel)).toEqual([
      "G1 (retired)",
      "One-month guarantee: money back",
      "G3 (retired)",
      "G4 (retired)",
      "We keep looking",
    ]);
  });
});

describe("oneMonthRule", () => {
  it.each(RETIRED)("refuses %s as promise_retired", (promise) => {
    expect(oneMonthRule({ ...RECORD, promise })).toEqual({ ok: false, error: "promise_retired" });
  });

  it("keeps money back's amount as typed", () => {
    expect(oneMonthRule(RECORD)).toEqual({ ok: true, value: RECORD });
  });

  it("saves we keep looking with no payout, whatever was sent, without changing the input", () => {
    const input = { ...RECORD, promise: "G5" as const, paidOutPence: 30050 };
    const ruled = oneMonthRule(input);
    expect(ruled).toEqual({ ok: true, value: { ...input, paidOutPence: NO_PAYOUT } });
    expect(input.paidOutPence).toBe(30050);
    expect(NO_PAYOUT).toBe(0);
  });
});

describe("penceToPoundsInput", () => {
  it.each([
    [94000, "940.00"],
    [79000, "790.00"],
    [0, "0.00"],
    [5, "0.05"],
    [30050, "300.50"],
    [150000, "1500.00"],
  ])("%i pence → %s", (pence, text) => {
    expect(penceToPoundsInput(pence)).toBe(text);
  });

  it("round-trips through the form's own parser", () => {
    for (const pence of [0, 1, 99, 100, 15000, 79000, 94000, 150000]) {
      expect(poundsToPence(penceToPoundsInput(pence))).toBe(pence);
    }
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("refuses %s (a programming error)", (pence) => {
    expect(() => penceToPoundsInput(pence)).toThrow(RangeError);
  });
});
