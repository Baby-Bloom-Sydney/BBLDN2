/**
 * Stripe webhook route — the balance bill's PaymentIntent (brief 07, plan 07 R8).
 *
 * A PaymentIntent carrying the marker goes to 07's branch first and is recorded whatever the flag; its outcome
 * (applied / ignored) or its throw (unresolved, 500) passes through the outcome ledger as any handler's does.
 * Events without the marker go to today's handlers unchanged: `payment_intent.payment_failed` to
 * `handlePaymentIntentFailed`, `payment_intent.succeeded` to nothing (`ignored`). `route.test.ts` is unchanged.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  handlePaymentIntentFailed: vi.fn(),
  recordBalanceIntent: vi.fn(),
  other: vi.fn(),
  verify: vi.fn(),
  writes: [] as Array<{ op: string; payload: unknown }>,
}));

vi.mock("./handlers", () => ({
  handleCheckoutCompleted: h.other,
  handleSubscriptionUpdated: h.other,
  handleSubscriptionDeleted: h.other,
  handleInvoiceSucceeded: h.other,
  handleInvoiceFailed: h.other,
  handlePaymentIntentFailed: h.handlePaymentIntentFailed,
  handleChargeRefunded: h.other,
  handleAccountUpdated: h.other,
  handleAccountDeauthorized: h.other,
  handleCapabilityUpdated: h.other,
  handlePayoutCreated: h.other,
  handlePayoutPaid: h.other,
  handlePayoutFailed: h.other,
}));
vi.mock("@/lib/payments/dfy-webhook", () => ({ handleDfyLinkCompleted: h.other }));
vi.mock("@/lib/payments/balance/record", () => ({ recordBalanceIntent: h.recordBalanceIntent }));
vi.mock("@/lib/stripe/webhooks", () => ({ verifyWebhookSignature: (...args: unknown[]) => h.verify(...args) }));

const ADMIN = vi.hoisted(() => ({ tag: "admin" }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    ...ADMIN,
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
        return op === "insert" ? { data: { id: "row1" }, error: null } : op === "update" ? { data: null, error: null } : { data: { retry_count: 0 }, error: null };
      };
      b.maybeSingle = async () => settle();
      b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(settle()).then(res, rej);
      return b;
    },
  }),
}));

const BILL = "b0700000-0000-4000-8000-000000000011";
const marked = (over: Record<string, unknown> = {}) => ({ id: "pi_b07_1", amount: 79_000, metadata: { bb_balance_bill: BILL, user_id: "u1" }, ...over });
const unmarked = { id: "pi_ss_1", amount: 1_999, metadata: { user_id: "u1" } };

beforeEach(() => {
  for (const fn of [h.handlePaymentIntentFailed, h.recordBalanceIntent, h.other, h.verify]) fn.mockReset();
  h.verify.mockImplementation((raw: string) => JSON.parse(raw));
  h.writes = [];
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "test-webhook-secret");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => vi.unstubAllEnvs());

async function post(event: Record<string, unknown>) {
  const { POST } = await import("./route");
  const req = new NextRequest("http://localhost/api/webhooks/stripe", {
    method: "POST",
    body: JSON.stringify(event),
    headers: { "stripe-signature": "t=1,v1=x" },
  });
  return POST(req);
}

const lastUpdate = () => h.writes.filter((w) => w.op === "update").at(-1)?.payload as Record<string, unknown> | undefined;

describe("payment_intent.succeeded", () => {
  it.each([undefined, "false", "true"])("marked → 07's recorder with the intent, whatever the flag (%s)", async (flag) => {
    if (flag !== undefined) vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", flag);
    h.recordBalanceIntent.mockResolvedValue("applied");
    const pi = marked({ status: "succeeded", amount_received: 79_000 });
    const res = await post({ id: "evt_b1", type: "payment_intent.succeeded", data: { object: pi } });
    expect(res.status).toBe(200);
    expect(h.recordBalanceIntent).toHaveBeenCalledTimes(1);
    expect(h.recordBalanceIntent).toHaveBeenCalledWith(expect.objectContaining(ADMIN), pi);
    expect(lastUpdate()).toMatchObject({ outcome: "applied", processed_at: expect.any(String) });
    expect(h.other).not.toHaveBeenCalled();
  });

  it("unmarked → ignored, as before; the recorder is not called", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    const res = await post({ id: "evt_b2", type: "payment_intent.succeeded", data: { object: unmarked } });
    expect(res.status).toBe(200);
    expect(h.recordBalanceIntent).not.toHaveBeenCalled();
    expect(lastUpdate()).toMatchObject({ outcome: "ignored", processed_at: expect.any(String) });
  });

  it("a replay the recorder ignores → ignored", async () => {
    h.recordBalanceIntent.mockResolvedValue("ignored");
    await post({ id: "evt_b3", type: "payment_intent.succeeded", data: { object: marked({ status: "succeeded" }) } });
    expect(lastUpdate()).toMatchObject({ outcome: "ignored" });
  });

  it("an unknown intent or a wrong amount (the recorder throws) → unresolved, 500, processed_at left NULL", async () => {
    h.recordBalanceIntent.mockRejectedValue(new Error("balance intent: amount_mismatch"));
    const res = await post({ id: "evt_b4", type: "payment_intent.succeeded", data: { object: marked({ status: "succeeded" }) } });
    expect(res.status).toBe(500);
    expect(lastUpdate()).toEqual({ outcome: "unresolved", processing_error: "balance intent: amount_mismatch", retry_count: 1 });
    expect(h.writes.some((w) => (w.payload as Record<string, unknown>).processed_at)).toBe(false);
  });
});

describe("payment_intent.payment_failed", () => {
  it("marked → 07's recorder first; today's handler is not called", async () => {
    h.recordBalanceIntent.mockResolvedValue("applied");
    const pi = marked({ status: "requires_payment_method", last_payment_error: { code: "card_declined" } });
    const res = await post({ id: "evt_b5", type: "payment_intent.payment_failed", data: { object: pi } });
    expect(res.status).toBe(200);
    expect(h.recordBalanceIntent).toHaveBeenCalledWith(expect.objectContaining(ADMIN), pi);
    expect(h.handlePaymentIntentFailed).not.toHaveBeenCalled();
    expect(lastUpdate()).toMatchObject({ outcome: "applied" });
  });

  it.each([undefined, "true"])("unmarked → today's handler with the whole event, unchanged (flag %s)", async (flag) => {
    if (flag !== undefined) vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", flag);
    h.handlePaymentIntentFailed.mockResolvedValue("applied");
    const event = { id: "evt_b6", type: "payment_intent.payment_failed", data: { object: unmarked } };
    await post(event);
    expect(h.handlePaymentIntentFailed).toHaveBeenCalledTimes(1);
    expect(h.handlePaymentIntentFailed).toHaveBeenCalledWith(expect.objectContaining(ADMIN), event);
    expect(h.recordBalanceIntent).not.toHaveBeenCalled();
    expect(lastUpdate()).toMatchObject({ outcome: "applied" });
  });

  it("a marked failure the recorder throws on → unresolved, 500", async () => {
    h.recordBalanceIntent.mockRejectedValue(new Error("balance intent: unknown_intent"));
    const res = await post({ id: "evt_b7", type: "payment_intent.payment_failed", data: { object: marked() } });
    expect(res.status).toBe(500);
    expect(lastUpdate()).toMatchObject({ outcome: "unresolved", processing_error: "balance intent: unknown_intent" });
  });
});
