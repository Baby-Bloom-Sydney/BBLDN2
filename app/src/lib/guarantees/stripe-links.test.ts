/**
 * Stripe Dashboard links for the family's payments (plan 08 R10; brief 08 §0.4, §9 item 5): `/test/` only in test
 * mode, none when the mode is unset, none for an id that is not a PaymentIntent id.
 * BB-wave2-231126/b08, 2026-12-18.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentMode, paymentHref } from "./stripe-links";

afterEach(() => vi.unstubAllEnvs());

describe("paymentHref", () => {
  it("test mode: the payment under /test/", () => {
    expect(paymentHref("test", "pi_3QxYz12AbC")).toBe("https://dashboard.stripe.com/test/payments/pi_3QxYz12AbC");
  });

  it("live mode: the same with no /test/", () => {
    expect(paymentHref("live", "pi_3QxYz12AbC")).toBe("https://dashboard.stripe.com/payments/pi_3QxYz12AbC");
  });

  it("no link when the mode is unset or there is no payment", () => {
    expect(paymentHref(null, "pi_3QxYz12AbC")).toBeNull();
    expect(paymentHref("test", null)).toBeNull();
  });

  it.each(["pi_", "ch_3QxYz12AbC", "PI_3QxYz12AbC", "pi_1/../../x", "pi_1 2", "pi_abc?x=1", "pi_abc#x", " pi_abc", "pi_abc\n"])(
    "no link for a malformed id %j",
    (id) => {
      expect(paymentHref("test", id)).toBeNull();
    },
  );
});

describe("currentMode", () => {
  it.each([["test", "test"], ["live", "live"]] as const)("STRIPE_MODE=%s → %s", (value, mode) => {
    vi.stubEnv("STRIPE_MODE", value);
    expect(currentMode()).toBe(mode);
  });

  it.each([["unset", undefined], ["empty", ""], ["TEST", "TEST"], ["a typo", "tset"]])("%s → null, never a throw", (_label, value) => {
    vi.stubEnv("STRIPE_MODE", value as string);
    expect(currentMode()).toBeNull();
  });
});
