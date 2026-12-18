/**
 * Unit 4f (LDN2 Stage 4, brief item 5) — `assertKeyMatchesMode` is the guard that keeps
 * live money off the London preview: STRIPE_MODE=test must refuse a live key.
 *
 * Brief 09 (plan 09 steps 1–2) — the mirror image: on Vercel's production deployment
 * (`VERCEL_ENV=production`) Stripe runs live or not at all. And the client stays the only
 * place in `src/` that builds a Stripe client or reads the secret key, so no call slips past.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetStripeClientForTests, getStripeClient, getStripeMode } from "./client";

describe("getStripeClient — key must match STRIPE_MODE", () => {
  beforeEach(() => {
    __resetStripeClientForTests();
    // These cases run as a laptop: no Vercel environment.
    vi.stubEnv("VERCEL_ENV", undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    __resetStripeClientForTests();
  });

  it.each(["sk_live_x", "rk_live_x"])("STRIPE_MODE=test refuses a live key (%s)", (key) => {
    vi.stubEnv("STRIPE_MODE", "test");
    vi.stubEnv("STRIPE_SECRET_KEY", key);
    expect(() => getStripeClient()).toThrow(/STRIPE_MODE=test requires a test/);
  });

  it.each(["sk_test_x", "rk_test_x"])("STRIPE_MODE=test accepts a test key (%s)", (key) => {
    vi.stubEnv("STRIPE_MODE", "test");
    vi.stubEnv("STRIPE_SECRET_KEY", key);
    expect(() => getStripeClient()).not.toThrow();
  });

  it("STRIPE_MODE=live refuses a test key", () => {
    vi.stubEnv("STRIPE_MODE", "live");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    expect(() => getStripeClient()).toThrow(/STRIPE_MODE=live requires a live/);
  });

  it("an unset or unknown STRIPE_MODE fails closed", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    vi.stubEnv("STRIPE_MODE", "");
    expect(() => getStripeClient()).toThrow(/STRIPE_MODE must be/);
    vi.stubEnv("STRIPE_MODE", "prod");
    expect(() => getStripeMode()).toThrow(/STRIPE_MODE must be/);
  });

  it("a missing key fails closed", () => {
    vi.stubEnv("STRIPE_MODE", "test");
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(() => getStripeClient()).toThrow(/Missing required env var: STRIPE_SECRET_KEY/);
  });

  it("an unknown STRIPE_MODE is named, never echoed", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    vi.stubEnv("STRIPE_MODE", "staging-xyz");
    for (const call of [getStripeClient, getStripeMode]) {
      expect(call).toThrow("STRIPE_MODE must be 'test' or 'live'");
      expect(call).not.toThrow(/staging-xyz/);
    }
  });
});

const REFUSAL = "production requires STRIPE_MODE=live";
const KEY_TEXT = /[sr]k_(test|live)_/;

/** Each env var set, or removed when `undefined`. */
function env(vars: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
}

describe("brief 09 — production runs on live Stripe or not at all", () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    __resetStripeClientForTests();
    log = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    __resetStripeClientForTests();
  });

  it("production + STRIPE_MODE=test + a test key → refused; the message and the one log line name STRIPE_MODE, no key", () => {
    env({ VERCEL_ENV: "production", STRIPE_MODE: "test", STRIPE_SECRET_KEY: "sk_test_x" });
    expect(() => getStripeClient()).toThrow(REFUSAL);
    expect(() => getStripeClient()).not.toThrow(KEY_TEXT);
    const lines = log.mock.calls.map((args: unknown[]) => args.map(String).join(" "));
    expect(lines).toEqual([`[stripe] refused: ${REFUSAL}`, `[stripe] refused: ${REFUSAL}`]);
    expect(lines.join("\n")).not.toMatch(KEY_TEXT);
  });

  it("production + STRIPE_MODE=test + a live key → refused by the production rule first", () => {
    env({ VERCEL_ENV: "production", STRIPE_MODE: "test", STRIPE_SECRET_KEY: "sk_live_x" });
    expect(() => getStripeClient()).toThrow(REFUSAL);
  });

  it("production + STRIPE_MODE=live + a test key → refused (today's key rule, pinned for production)", () => {
    env({ VERCEL_ENV: "production", STRIPE_MODE: "live", STRIPE_SECRET_KEY: "sk_test_x" });
    expect(() => getStripeClient()).toThrow(/STRIPE_MODE=live requires a live/);
  });

  it.each(["sk_live_x", "rk_live_x"])("production + STRIPE_MODE=live + a live key (%s) → built", (key) => {
    env({ VERCEL_ENV: "production", STRIPE_MODE: "live", STRIPE_SECRET_KEY: key });
    expect(getStripeClient().checkout.sessions).toBeDefined();
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ["preview", "test", "sk_test_x"],
    ["preview", "live", "sk_live_x"],
    ["development", "test", "sk_test_x"],
    [undefined, "test", "sk_test_x"],
    [undefined, "live", "rk_live_x"],
  ])("VERCEL_ENV=%s + STRIPE_MODE=%s + a matching key → built, as today", (vercelEnv, mode, key) => {
    env({ VERCEL_ENV: vercelEnv, STRIPE_MODE: mode, STRIPE_SECRET_KEY: key });
    expect(getStripeClient().checkout.sessions).toBeDefined();
    expect(log).not.toHaveBeenCalled();
  });

  it("a refused call caches nothing: the next call refuses again, and the fixed setting builds", () => {
    env({ VERCEL_ENV: "production", STRIPE_MODE: "test", STRIPE_SECRET_KEY: "sk_test_x" });
    expect(() => getStripeClient()).toThrow(REFUSAL);
    expect(() => getStripeClient()).toThrow(REFUSAL);
    env({ STRIPE_MODE: "live", STRIPE_SECRET_KEY: "sk_live_x" });
    expect(getStripeClient().checkout.sessions).toBeDefined();
  });

  it("getStripeMode(): production + test → refused with the same line; production + live → live", () => {
    env({ VERCEL_ENV: "production", STRIPE_MODE: "test" });
    expect(() => getStripeMode()).toThrow(REFUSAL);
    expect(log.mock.calls.map((args: unknown[]) => args.map(String).join(" "))).toEqual([`[stripe] refused: ${REFUSAL}`]);
    env({ STRIPE_MODE: "live" });
    expect(getStripeMode()).toBe("live");
  });

  it.each(["preview", "development", undefined])("getStripeMode(): VERCEL_ENV=%s + test → test, as today", (vercelEnv) => {
    env({ VERCEL_ENV: vercelEnv, STRIPE_MODE: "test" });
    expect(getStripeMode()).toBe("test");
    expect(log).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// The single seam (plan 09 step 2): every Stripe call goes through getStripeClient().
// ---------------------------------------------------------------------------

const SRC = path.resolve(__dirname, "../..");
const CLIENT = path.join("lib", "stripe", "client.ts");

/** What only the client may do, in every spelling that builds a client or reaches the secret key. */
const SEAM_PATTERNS: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: "builds a Stripe client", re: /new\s+Stripe\s*\(/ },
  { name: "names the secret key", re: /STRIPE_SECRET_KEY/ },
  { name: "imports the stripe package at run time", re: /^import\s+(?!type\b)[^;]*\bfrom\s*["']stripe["']|\b(?:require|import)\s*\(\s*["']stripe["']\s*\)/m },
];

function seamSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return seamSourceFiles(full);
    if (!/\.(tsx?|m?js|cjs)$/.test(entry.name)) return [];
    if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name) || /\.test-util\.tsx?$/.test(entry.name)) return [];
    return [full];
  });
}

function seamHits(source: string): string[] {
  return SEAM_PATTERNS.filter(({ re }) => re.test(source)).map(({ name }) => name);
}

describe("the Stripe client is the only seam in src/", () => {
  it("no file but client.ts builds a client, names the secret key or imports stripe at run time", () => {
    const offending = seamSourceFiles(SRC)
      .filter((file) => path.relative(SRC, file) !== CLIENT)
      .flatMap((file) => seamHits(readFileSync(file, "utf8")).map((name) => `src/${path.relative(SRC, file)} — ${name}`));
    expect(offending).toEqual([]);
  });

  it("the scan is not vacuous: client.ts itself trips every pattern, and so does each spelling", () => {
    expect(seamHits(readFileSync(path.join(SRC, CLIENT), "utf8"))).toEqual(SEAM_PATTERNS.map(({ name }) => name));
    const spellings = [
      'const s = new Stripe(key, {});',
      "const k = process.env.STRIPE_SECRET_KEY;",
      'const k = process.env["STRIPE_SECRET_KEY"];',
      'import StripeSdk from "stripe";',
      "import Stripe, { type Checkout } from 'stripe';",
      'const { default: S } = await import("stripe");',
      'const S = require("stripe");',
    ];
    for (const spelling of spellings) expect(seamHits(spelling), spelling).not.toEqual([]);
    expect(seamHits('import type Stripe from "stripe";')).toEqual([]);
  });

  it("scans the real tree", () => {
    expect(seamSourceFiles(SRC).length).toBeGreaterThan(500);
  });
});
