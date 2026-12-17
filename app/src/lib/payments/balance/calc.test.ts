import { describe, it, expect } from "vitest";
import { computeBill, depositCreditPence, estimateHours, firstWeekPence, isBillHours } from "./calc";
import cases from "./bill-cases.json";

const TERMS = cases.terms;

describe("the shared case table (also run by the SQL harness)", () => {
  it.each(cases.bills.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const firstWeek = firstWeekPence(c.hours, TERMS);
    expect(firstWeek).toBe(c.firstWeekPence);
    const deposit = depositCreditPence({
      depositPence: c.depositPence,
      depositPaid: c.depositPaid,
      depositRefunded: c.depositRefunded,
    });
    expect(computeBill({ feePence: TERMS.feePence, firstWeekPence: firstWeek, goodwillPence: c.goodwillPence, depositCreditPence: deposit })).toEqual({
      chargePence: c.chargePence,
      owedBackPence: c.owedBackPence,
    });
  });

  it.each(cases.estimates.map((c) => [c.name, c] as const))("estimate: %s", (_name, c) => {
    const hours = estimateHours(c.hoursPerWeek, TERMS);
    expect(hours).toBe(c.estimateHours);
    if (hours === null) return;
    const firstWeek = firstWeekPence(hours, TERMS);
    expect(firstWeek).toBe(c.firstWeekPence);
    const deposit = depositCreditPence({ depositPence: 15_000, depositPaid: true, depositRefunded: false });
    expect(computeBill({ feePence: TERMS.feePence, firstWeekPence: firstWeek, goodwillPence: [], depositCreditPence: deposit }).chargePence).toBe(c.chargePence);
  });
});

describe("isBillHours()", () => {
  it.each([0.25, 1, 27.75, 37.5, 168])("accepts %s", (h) => expect(isBillHours(h)).toBe(true));
  it.each([0, -1, 0.1, 28.3, 168.25, Number.NaN, Number.POSITIVE_INFINITY])("refuses %s", (h) => expect(isBillHours(h)).toBe(false));
});

describe("firstWeekPence()", () => {
  it("min(hours, cap) × the flat rate, whole pence", () => {
    expect(firstWeekPence(0.25, TERMS)).toBe(500);
    expect(firstWeekPence(37.5, TERMS)).toBe(75_000);
    expect(firstWeekPence(168, TERMS)).toBe(75_000);
  });

  it("uses the bill's own terms, not today's config", () => {
    expect(firstWeekPence(10, { feePence: 1, flatHourlyPence: 1_000, maxHours: 8 })).toBe(8_000);
  });

  it("rounds to whole pence when an old rate and a quarter hour leave a fraction", () => {
    expect(firstWeekPence(0.25, { feePence: 1, flatHourlyPence: 1_001, maxHours: 40 })).toBe(250);
    expect(firstWeekPence(0.5, { feePence: 1, flatHourlyPence: 1_001, maxHours: 40 })).toBe(501);
  });

  it("throws on hours that are not quarter steps in (0, 168]", () => {
    expect(() => firstWeekPence(0, TERMS)).toThrow(RangeError);
    expect(() => firstWeekPence(28.1, TERMS)).toThrow(RangeError);
  });
});

describe("estimateHours()", () => {
  it("caps the position's weekly hours at the bill's cap", () => {
    expect(estimateHours(8, TERMS)).toBe(8);
    expect(estimateHours(37.5, TERMS)).toBe(37.5);
    expect(estimateHours(45, TERMS)).toBe(37.5);
  });

  it.each([[null], [undefined], [0], [-5], [Number.NaN]])("null for %s", (h) => {
    expect(estimateHours(h as number | null | undefined, TERMS)).toBeNull();
  });

  it("null when the hours are not a quarter step", () => {
    expect(estimateHours(25.1, TERMS)).toBeNull();
  });
});

describe("depositCreditPence()", () => {
  it("what she paid, while not refunded", () => {
    expect(depositCreditPence({ depositPence: 15_000, depositPaid: true, depositRefunded: false })).toBe(15_000);
  });

  it.each([
    ["not paid", { depositPence: 15_000, depositPaid: false, depositRefunded: false }],
    ["refunded", { depositPence: 15_000, depositPaid: true, depositRefunded: true }],
    ["no recorded amount", { depositPence: null, depositPaid: true, depositRefunded: false }],
  ])("0 when %s", (_label, d) => {
    expect(depositCreditPence(d)).toBe(0);
  });
});

describe("computeBill()", () => {
  it("is fee − first week − goodwill − deposit, split into due or owed back", () => {
    expect(computeBill({ feePence: 1_000, firstWeekPence: 200, goodwillPence: [100, 50], depositCreditPence: 150 })).toEqual({ chargePence: 500, owedBackPence: 0 });
    expect(computeBill({ feePence: 1_000, firstWeekPence: 900, goodwillPence: [300], depositCreditPence: 0 })).toEqual({ chargePence: 0, owedBackPence: 200 });
  });

  it("returns a frozen result", () => {
    expect(Object.isFrozen(computeBill({ feePence: 1, firstWeekPence: 0, goodwillPence: [], depositCreditPence: 0 }))).toBe(true);
  });

  it.each([
    ["a fractional fee", { feePence: 1.5, firstWeekPence: 0, goodwillPence: [], depositCreditPence: 0 }],
    ["a negative first week", { feePence: 1, firstWeekPence: -1, goodwillPence: [], depositCreditPence: 0 }],
    ["a fractional goodwill line", { feePence: 1, firstWeekPence: 0, goodwillPence: [0.5], depositCreditPence: 0 }],
    ["a negative deposit", { feePence: 1, firstWeekPence: 0, goodwillPence: [], depositCreditPence: -1 }],
  ])("throws on %s", (_label, input) => {
    expect(() => computeBill(input)).toThrow(RangeError);
  });
});
