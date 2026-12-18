/**
 * The publishable key for the payment page (plan 07 row `publishable-key.ts`, C6; brief 09 §6). Read on the server at
 * request time; missing, malformed, or of a mode other than `getStripeMode()`'s → not available, and the page says
 * "Payment is not available right now." The key is never logged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPublishableKey } from "./publishable-key";

const TEST_KEY = "pk_test_51ExampleOnlyKeyForTests000";
const LIVE_KEY = "pk_live_51ExampleOnlyKeyForTests000";

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  log.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("readPublishableKey", () => {
  it.each([
    ["test", TEST_KEY],
    ["live", LIVE_KEY],
  ])("hands back a %s key when the mode is the same", (mode, key) => {
    vi.stubEnv("STRIPE_MODE", mode);
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", key);
    expect(readPublishableKey()).toEqual({ ok: true, key });
  });

  it.each([
    ["missing", "test", undefined],
    ["empty", "test", ""],
    ["a live key in test mode", "test", LIVE_KEY],
    ["a test key in live mode", "live", TEST_KEY],
    ["a secret key", "test", "sk_test_51ExampleOnlyKeyForTests000"],
    ["a key with a space", "test", "pk_test_51Example OnlyKey"],
    ["a prefix only", "test", "pk_test_"],
  ])("is not available when the key is %s, and logs no key", (_why, mode, key) => {
    vi.stubEnv("STRIPE_MODE", mode);
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", key);
    expect(readPublishableKey()).toEqual({ ok: false });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/[ps]k_(test|live)_/);
  });

  it.each([
    ["unset", undefined],
    ["unknown", "staging"],
  ])("is not available when the Stripe mode is %s", (_why, mode) => {
    vi.stubEnv("STRIPE_MODE", mode);
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", TEST_KEY);
    expect(readPublishableKey()).toEqual({ ok: false });
  });

  it("reads the key at request time, not at build time", () => {
    vi.stubEnv("STRIPE_MODE", "test");
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", TEST_KEY);
    expect(readPublishableKey()).toEqual({ ok: true, key: TEST_KEY });
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", undefined);
    expect(readPublishableKey()).toEqual({ ok: false });
  });
});

describe("readPublishableKey on production (brief 09 §6, plan 09 step 5)", () => {
  it("production + STRIPE_MODE=test + a test key → not available; the refusal names STRIPE_MODE, no key logged", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("STRIPE_MODE", "test");
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", TEST_KEY);
    expect(readPublishableKey()).toEqual({ ok: false });
    expect(JSON.stringify(log.mock.calls)).toContain("production requires STRIPE_MODE=live");
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/[ps]k_(test|live)_/);
  });

  it("production + STRIPE_MODE=live + a live key → handed back", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("STRIPE_MODE", "live");
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", LIVE_KEY);
    expect(readPublishableKey()).toEqual({ ok: true, key: LIVE_KEY });
  });

  it("production + STRIPE_MODE=live + a test key → not available", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("STRIPE_MODE", "live");
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", TEST_KEY);
    expect(readPublishableKey()).toEqual({ ok: false });
  });

  it.each(["preview", undefined])("VERCEL_ENV=%s + STRIPE_MODE=test + a test key → handed back, as today", (vercelEnv) => {
    vi.stubEnv("VERCEL_ENV", vercelEnv);
    vi.stubEnv("STRIPE_MODE", "test");
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", TEST_KEY);
    expect(readPublishableKey()).toEqual({ ok: true, key: TEST_KEY });
  });
});
