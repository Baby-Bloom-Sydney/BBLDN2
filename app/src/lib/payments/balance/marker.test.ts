/**
 * The balance marker (plan 07 R4, R8): a PaymentIntent whose metadata carries `bb_balance_bill` is the bill's own,
 * and the webhook sends it to 07's branch first. Anything else is not marked.
 */
import { describe, expect, it } from "vitest";
import { BALANCE_MARKER, isBalanceIntent } from "./marker";

const BILL = "b0700000-0000-4000-8000-000000000011";

describe("isBalanceIntent", () => {
  it("the marker's key is pinned", () => {
    expect(BALANCE_MARKER).toBe("bb_balance_bill");
  });

  it("marked: the metadata carries the bill id", () => {
    expect(isBalanceIntent({ id: "pi_1", metadata: { [BALANCE_MARKER]: BILL, user_id: "u1" } })).toBe(true);
  });

  it.each([
    ["no object", null],
    ["not an object", "pi_1"],
    ["no metadata", { id: "pi_1" }],
    ["null metadata", { id: "pi_1", metadata: null }],
    ["metadata as text", { id: "pi_1", metadata: "bb_balance_bill" }],
    ["empty metadata", { id: "pi_1", metadata: {} }],
    ["an empty marker", { id: "pi_1", metadata: { [BALANCE_MARKER]: "" } }],
    ["a marker that isn't text", { id: "pi_1", metadata: { [BALANCE_MARKER]: 11 } }],
    ["a deposit link's metadata", { id: "pi_1", metadata: { link_kind: "deposit", user_id: "u1" } }],
    ["a self-serve intent's metadata", { id: "pi_1", metadata: { user_id: "u1" } }],
  ])("not marked: %s", (_label, pi) => {
    expect(isBalanceIntent(pi)).toBe(false);
  });

  it("an inherited key is not the marker", () => {
    const metadata = Object.create({ [BALANCE_MARKER]: BILL }) as Record<string, unknown>;
    expect(isBalanceIntent({ id: "pi_1", metadata })).toBe(false);
  });
});
