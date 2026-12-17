import { describe, it, expect } from "vitest";
import { PRICES } from "@/config/prices";
import { FIRST_WEEK_OFF_BILL } from "@/config/offer";
import { currentTerms, termsOf } from "./terms";
import cases from "./bill-cases.json";

describe("currentTerms()", () => {
  it("comes from config only", () => {
    expect(currentTerms()).toEqual({
      feePence: PRICES.dfy.feePence,
      flatHourlyPence: FIRST_WEEK_OFF_BILL.flatHourlyPence,
      maxHours: FIRST_WEEK_OFF_BILL.maxHours,
    });
  });

  it("matches the shared case table's terms, so the SQL harness tests today's offer", () => {
    expect(currentTerms()).toEqual(cases.terms);
  });

  it("is frozen", () => {
    expect(Object.isFrozen(currentTerms())).toBe(true);
  });
});

describe("termsOf(bill copy)", () => {
  it("reads the bill's own copy, numeric hours as a number or a string", () => {
    expect(termsOf({ fee_pence: 150_000, flat_hourly_pence: 2_000, max_hours: "37.5" })).toEqual({
      feePence: 150_000,
      flatHourlyPence: 2_000,
      maxHours: 37.5,
    });
    expect(termsOf({ fee_pence: 120_000, flat_hourly_pence: 1_800, max_hours: 40 })?.maxHours).toBe(40);
  });

  it.each([
    ["a missing fee", { fee_pence: null, flat_hourly_pence: 2_000, max_hours: 37.5 }],
    ["a missing rate", { fee_pence: 150_000, flat_hourly_pence: undefined, max_hours: 37.5 }],
    ["missing hours", { fee_pence: 150_000, flat_hourly_pence: 2_000, max_hours: null }],
    ["a fractional fee", { fee_pence: 1.5, flat_hourly_pence: 2_000, max_hours: 37.5 }],
    ["a negative rate", { fee_pence: 150_000, flat_hourly_pence: -1, max_hours: 37.5 }],
    ["hours that are not a number", { fee_pence: 150_000, flat_hourly_pence: 2_000, max_hours: "lots" }],
    ["zero hours", { fee_pence: 150_000, flat_hourly_pence: 2_000, max_hours: 0 }],
  ])("null for %s", (_label, row) => {
    expect(termsOf(row)).toBeNull();
  });
});
