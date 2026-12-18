/**
 * Stripe SDK singleton — the only place in the codebase that constructs a
 * `Stripe` instance. Everything else imports `getStripeClient()` (or one of
 * the wrapper modules in this folder).
 *
 * Spec: `system/APP/PAYMENTS/04-stripe-integration.md` §2 (env vars) + §4
 * (module structure).
 *
 * Mode is gated by `STRIPE_MODE`. The `STRIPE_SECRET_KEY` env var must
 * hold a key matching the mode — `sk_{test,live}_*` (full secret) or
 * `rk_{test,live}_*` (restricted key). We do NOT auto-pick keys based on
 * mode. Mismatched mode + key throws on construction. Restricted keys
 * are preferred for production because they limit blast radius if
 * compromised.
 *
 * Brief 09: production runs on live Stripe or not at all. On Vercel's
 * production deployment (`VERCEL_ENV=production`) any `STRIPE_MODE` but
 * `live` is refused before a client is built or a mode is handed out, so
 * every Stripe call fails and the server log names the setting (never a
 * value). Preview, a laptop and CI are unchanged.
 *
 * Server-only. Importing this from a `'use client'` module will fail at
 * build time because Stripe's Node SDK is not browser-safe.
 */

import Stripe from "stripe";

import type { StripeMode } from "@/types/payments";
import { SITE_NAME, SITE_URL } from "@/lib/constants";

const STRIPE_API_VERSION = "2026-04-22.dahlia" as const;

let cachedClient: Stripe | null = null;

function readEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.length === 0) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

function readMode(): StripeMode {
  const raw = process.env.STRIPE_MODE;
  if (raw === "live") return "live";
  if (raw === "test") return "test";
  // The setting is named, never echoed (brief 09 §0.1).
  throw new Error("STRIPE_MODE must be 'test' or 'live'");
}

const PRODUCTION_REFUSAL = "production requires STRIPE_MODE=live";

/**
 * True on Vercel's production deployment only. The preview reads `preview`,
 * `vercel dev` reads `development`, and a laptop or CI has none. `NODE_ENV`
 * can't tell them apart: the preview also builds and serves in production
 * mode. Read on the server at run time; never inlined into a build.
 */
export function isProductionDeployment(): boolean {
  return process.env.VERCEL_ENV === "production";
}

/** Brief 09: on production, any mode but `live` is refused, with one log line naming the setting. */
function assertLiveOnProduction(mode: StripeMode): void {
  if (mode === "live" || !isProductionDeployment()) return;
  console.error(`[stripe] refused: ${PRODUCTION_REFUSAL}`);
  throw new Error(PRODUCTION_REFUSAL);
}

function assertKeyMatchesMode(secretKey: string, mode: StripeMode): void {
  const isLive =
    secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_");
  const isTest =
    secretKey.startsWith("sk_test_") || secretKey.startsWith("rk_test_");
  if (mode === "live" && !isLive) {
    throw new Error(
      "STRIPE_MODE=live requires a live STRIPE_SECRET_KEY (sk_live_* or rk_live_*)",
    );
  }
  if (mode === "test" && !isTest) {
    throw new Error(
      "STRIPE_MODE=test requires a test STRIPE_SECRET_KEY (sk_test_* or rk_test_*)",
    );
  }
}

/**
 * Returns the lazily-constructed Stripe client. Reads + validates env on
 * first call; subsequent calls return the cached instance. A refused call
 * caches nothing, so every later call is checked again.
 */
export function getStripeClient(): Stripe {
  if (cachedClient) return cachedClient;

  const secretKey = readEnv("STRIPE_SECRET_KEY");
  const mode = readMode();
  assertLiveOnProduction(mode);
  assertKeyMatchesMode(secretKey, mode);

  cachedClient = new Stripe(secretKey, {
    apiVersion: STRIPE_API_VERSION,
    typescript: true,
    appInfo: {
      name: SITE_NAME,
      url: SITE_URL,
    },
  });

  return cachedClient;
}

/**
 * Returns the resolved Stripe mode without forcing client construction.
 * Read by the payment page's publishable-key check. Throws on production
 * unless the mode is `live` (brief 09 §6); its caller turns that into
 * "not available".
 */
export function getStripeMode(): StripeMode {
  const mode = readMode();
  assertLiveOnProduction(mode);
  return mode;
}

/**
 * For tests: clear the cached client between cases so env-var changes
 * are observed. Not exported via the module barrel.
 */
export function __resetStripeClientForTests(): void {
  cachedClient = null;
}
