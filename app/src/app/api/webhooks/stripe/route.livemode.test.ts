/**
 * Stripe webhook route — test-mode events on production (brief 09 §0.2, §9.5–6; plan 09 step 3).
 *
 * Signatures here are real: each event is signed offline with stripe-node's test header and checked by the real
 * `verifyWebhookSignature` through the real client. Handlers and the admin client are fakes.
 * - On production (`VERCEL_ENV=production`), an event whose `livemode` is not `true` gets 400 after the signature
 *   check and before the event row: no admin client, no row, no handler.
 * - On production with `STRIPE_MODE=test`, the client refuses inside verification: today's 400, no row.
 * - On the preview and a laptop a test event is handled as today. `route.test.ts` is unchanged.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import Stripe from "stripe";

import { __resetStripeClientForTests } from "@/lib/stripe/client";

const h = vi.hoisted(() => ({
  handleChargeRefunded: vi.fn(),
  other: vi.fn(),
  adminMade: vi.fn(),
  writes: [] as Array<{ op: string; payload: unknown }>,
}));

vi.mock("./handlers", () => ({
  handleCheckoutCompleted: h.other,
  handleSubscriptionUpdated: h.other,
  handleSubscriptionDeleted: h.other,
  handleInvoiceSucceeded: h.other,
  handleInvoiceFailed: h.other,
  handlePaymentIntentFailed: h.other,
  handleChargeRefunded: h.handleChargeRefunded,
  handleAccountUpdated: h.other,
  handleAccountDeauthorized: h.other,
  handleCapabilityUpdated: h.other,
  handlePayoutCreated: h.other,
  handlePayoutPaid: h.other,
  handlePayoutFailed: h.other,
}));
vi.mock("@/lib/payments/dfy-webhook", () => ({ handleDfyLinkCompleted: h.other }));
vi.mock("@/lib/payments/balance/record", () => ({ recordBalanceIntent: h.other }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    h.adminMade();
    return {
      from: (table: string) => {
        if (table !== "stripe_webhook_events") throw new Error(`unexpected table ${table}`);
        let op = "select";
        let payload: unknown;
        const b: Record<string, unknown> = {};
        b.insert = (p: unknown) => ((op = "insert"), (payload = p), b);
        b.update = (p: unknown) => ((op = "update"), (payload = p), b);
        b.select = () => b;
        b.eq = () => b;
        const settle = () => {
          if (op !== "select") h.writes.push({ op, payload });
          return op === "insert" ? { data: { id: "row1" }, error: null } : { data: null, error: null };
        };
        b.maybeSingle = async () => settle();
        b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(settle()).then(res, rej);
        return b;
      },
    };
  },
}));

const WEBHOOK_SECRET = "whsec_placeholder_for_tests_only";
const REFUSED_LOG = "[stripe-webhook] test-mode event refused on production";

let errorLog: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  __resetStripeClientForTests();
  for (const fn of [h.handleChargeRefunded, h.other, h.adminMade]) fn.mockReset();
  h.handleChargeRefunded.mockResolvedValue("applied");
  h.writes = [];
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", WEBHOOK_SECRET);
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  __resetStripeClientForTests();
});

function settings(vercelEnv: string | undefined, mode: "test" | "live"): void {
  vi.stubEnv("VERCEL_ENV", vercelEnv);
  vi.stubEnv("STRIPE_MODE", mode);
  vi.stubEnv("STRIPE_SECRET_KEY", mode === "live" ? "sk_live_x" : "sk_test_x");
}

/** A charge.refunded event; `livemode` is left out when `omit` is passed. */
function refundEvent(id: string, livemode: unknown): Record<string, unknown> {
  const base = { id, object: "event", type: "charge.refunded", data: { object: { id: "ch_1", object: "charge" } } };
  return livemode === "omit" ? base : { ...base, livemode };
}

/** Posts the event signed with the endpoint's secret (or tampered after signing). */
async function post(event: Record<string, unknown>, opts: { tamper?: boolean } = {}) {
  const payload = JSON.stringify(event);
  const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const { POST } = await import("./route");
  const req = new NextRequest("http://localhost/api/webhooks/stripe", {
    method: "POST",
    body: opts.tamper ? payload.replace("ch_1", "ch_2") : payload,
    headers: { "stripe-signature": header },
  });
  return POST(req);
}

const inserts = () => h.writes.filter((w) => w.op === "insert");
const logged = () => errorLog.mock.calls.map((args: unknown[]) => args.map(String).join(" ")).join("\n");

describe("production (VERCEL_ENV=production, STRIPE_MODE=live)", () => {
  it.each([
    ["false", false],
    ["missing", "omit"],
    ["null", null],
    ['the string "true"', "true"],
  ])("a correctly signed event whose livemode is %s → 400, no admin client, no row, no handler", async (_why, livemode) => {
    settings("production", "live");
    const res = await post(refundEvent("evt_t1", livemode));
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("Test-mode event refused");
    expect(h.adminMade).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
    expect(h.handleChargeRefunded).not.toHaveBeenCalled();
    expect(h.other).not.toHaveBeenCalled();
    expect(logged()).toContain(`${REFUSED_LOG} evt_t1 charge.refunded`);
  });

  it("a live event → recorded and dispatched, 200", async () => {
    settings("production", "live");
    const res = await post(refundEvent("evt_l1", true));
    expect(res.status).toBe(200);
    expect(inserts()).toHaveLength(1);
    expect(h.handleChargeRefunded).toHaveBeenCalledTimes(1);
    expect(logged()).not.toContain(REFUSED_LOG);
  });

  it("the signature is checked first: a tampered test-mode body → today's 'Invalid signature'", async () => {
    settings("production", "live");
    const res = await post(refundEvent("evt_t2", false), { tamper: true });
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("Invalid signature");
    expect(h.writes).toEqual([]);
  });
});

describe("production with STRIPE_MODE=test", () => {
  it("the client refuses inside verification → today's 400, no row, no handler; the log names STRIPE_MODE", async () => {
    settings("production", "test");
    const res = await post(refundEvent("evt_t3", false));
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("Invalid signature");
    expect(h.adminMade).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
    expect(h.handleChargeRefunded).not.toHaveBeenCalled();
    expect(logged()).toContain("production requires STRIPE_MODE=live");
    expect(logged()).not.toMatch(/[sr]k_(test|live)_/);
  });
});

describe("preview and a laptop: test events as today", () => {
  it.each(["preview", "development", undefined])("VERCEL_ENV=%s + test mode + livemode false → recorded and dispatched, 200", async (vercelEnv) => {
    settings(vercelEnv, "test");
    const res = await post(refundEvent("evt_p1", false));
    expect(res.status).toBe(200);
    expect(inserts()).toHaveLength(1);
    expect(h.handleChargeRefunded).toHaveBeenCalledTimes(1);
    expect(h.writes.at(-1)).toMatchObject({ op: "update", payload: { outcome: "applied" } });
    expect(logged()).not.toContain(REFUSED_LOG);
  });
});
