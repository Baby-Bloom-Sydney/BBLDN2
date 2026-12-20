/**
 * Stripe webhook route — F-9: Stripe's redelivery of an event whose handler threw runs the handler again.
 *
 * On the unique-violation (`23505`) path the route re-claims the row with one conditional update
 * (`outcome` 'unresolved' → NULL, in flight) and dispatches again. Any other row state (applied, ignored,
 * NULL in flight) stays a duplicate, answered 200 as before. A failed re-claim answers 500 so Stripe retries.
 *
 * The fake is a small in-memory `stripe_webhook_events`: the event id is unique, `.eq` filters decide which
 * rows an update matches, and each query settles on its own tick, so two concurrent requests interleave
 * the way two serverless invocations would. A matched update is applied in one step, as Postgres does under
 * its row lock.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  type Filter = readonly [string, unknown];
  const table = new Map<string, Row>();
  const state = { reclaimError: null as null | { message: string } };

  const matches = (row: Row, filters: readonly Filter[]) => filters.every(([col, v]) => row[col] === v);
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  function settle(op: string, payload: Row | undefined, filters: readonly Filter[], selected: boolean) {
    if (op === "insert" && payload) {
      const id = String(payload.stripe_event_id);
      if (table.has(id)) return { data: null, error: { code: "23505", message: "duplicate key value" } };
      table.set(id, { id: `row_${id}`, outcome: null, processed_at: null, processing_error: null, retry_count: 0, ...payload });
      return { data: { id: `row_${id}` }, error: null };
    }
    const hit = [...table.values()].find((row) => matches(row, filters)) ?? null;
    if (op === "update" && payload) {
      if (state.reclaimError && filters.some(([col]) => col === "outcome")) return { data: null, error: state.reclaimError };
      if (hit) table.set(String(hit.stripe_event_id), { ...hit, ...payload });
      return { data: selected && hit ? { id: hit.id } : null, error: null };
    }
    return { data: hit, error: null };
  }

  function query() {
    const filters: Filter[] = [];
    let op = "select";
    let payload: Row | undefined;
    let selected = false;
    const run = () => tick().then(() => settle(op, payload, filters, selected));
    const b = {
      insert: (p: Row) => ((op = "insert"), (payload = p), b),
      update: (p: Row) => ((op = "update"), (payload = p), b),
      select: () => ((selected = true), b),
      eq: (col: string, v: unknown) => (filters.push([col, v]), b),
      maybeSingle: run,
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => run().then(res, rej),
    };
    return b;
  }

  return {
    handleDfyLinkCompleted: vi.fn(),
    handleChargeRefunded: vi.fn(),
    other: vi.fn(),
    verify: vi.fn(),
    table,
    state,
    query,
  };
});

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
vi.mock("@/lib/payments/dfy-webhook", () => ({ handleDfyLinkCompleted: h.handleDfyLinkCompleted }));
vi.mock("@/lib/payments/balance/record", () => ({ recordBalanceIntent: h.other }));
vi.mock("@/lib/stripe/webhooks", () => ({ verifyWebhookSignature: (...args: unknown[]) => h.verify(...args) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table !== "stripe_webhook_events") throw new Error(`unexpected table ${table}`);
      return h.query();
    },
  }),
}));

const DEPOSIT = {
  id: "evt_f9_deposit",
  type: "checkout.session.completed",
  data: { object: { id: "cs_f9_1", metadata: { link_kind: "deposit", user_id: "u1" } } },
};
const REFUND = { id: "evt_f9_refund", type: "charge.refunded", data: { object: { id: "ch_f9_1" } } };

beforeEach(() => {
  for (const fn of [h.handleDfyLinkCompleted, h.handleChargeRefunded, h.other, h.verify]) fn.mockReset();
  h.verify.mockImplementation((raw: string) => JSON.parse(raw));
  h.table.clear();
  h.state.reclaimError = null;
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
  const res = await POST(req);
  return { status: res.status, body: await res.text() };
}

const row = (id: string) => h.table.get(id);
const seed = (id: string, fields: Record<string, unknown>) =>
  h.table.set(id, { id: `row_${id}`, stripe_event_id: id, outcome: null, processed_at: null, processing_error: null, retry_count: 0, ...fields });

describe("F-9 — a redelivery after a throw runs the handler again", () => {
  it.each([
    ["the deposit link (brief 03)", DEPOSIT, "handleDfyLinkCompleted"],
    ["charge.refunded", REFUND, "handleChargeRefunded"],
  ] as const)("%s: throw → 500 unresolved; Stripe's redelivery runs it again → 200 applied", async (_name, event, fn) => {
    h[fn].mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce("applied");

    expect(await post(event)).toEqual({ status: 500, body: "Handler error" });
    expect(row(event.id)).toMatchObject({ outcome: "unresolved", processing_error: "db down", retry_count: 1, processed_at: null });

    expect(await post(event)).toEqual({ status: 200, body: "OK" });
    expect(h[fn]).toHaveBeenCalledTimes(2);
    expect(row(event.id)).toMatchObject({ outcome: "applied", processed_at: expect.any(String), retry_count: 1 });

    // Once it has applied, a further redelivery is a plain duplicate.
    expect(await post(event)).toEqual({ status: 200, body: "Duplicate or in-progress" });
    expect(h[fn]).toHaveBeenCalledTimes(2);
  });

  it("a redelivery that throws again stays unresolved: 500, retry_count 2, the new error kept", async () => {
    h.handleDfyLinkCompleted.mockRejectedValueOnce(new Error("first")).mockRejectedValueOnce(new Error("second"));
    await post(DEPOSIT);
    expect(await post(DEPOSIT)).toEqual({ status: 500, body: "Handler error" });
    expect(h.handleDfyLinkCompleted).toHaveBeenCalledTimes(2);
    expect(row(DEPOSIT.id)).toMatchObject({ outcome: "unresolved", processing_error: "second", retry_count: 2, processed_at: null });
  });

  it("two concurrent redeliveries of an unresolved event run the handler once", async () => {
    seed(DEPOSIT.id, { outcome: "unresolved", processing_error: "db down", retry_count: 1 });
    h.handleDfyLinkCompleted.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve("applied"), 5)));

    const answers = await Promise.all([post(DEPOSIT), post(DEPOSIT)]);

    expect(h.handleDfyLinkCompleted).toHaveBeenCalledTimes(1);
    expect(answers.map((a) => a.body).sort()).toEqual(["Duplicate or in-progress", "OK"]);
    expect(answers.every((a) => a.status === 200)).toBe(true);
    expect(row(DEPOSIT.id)).toMatchObject({ outcome: "applied", processed_at: expect.any(String) });
  });
});

describe("F-9 — every other duplicate is unchanged", () => {
  it.each([
    ["applied", { outcome: "applied", processed_at: "2026-12-18T00:00:00.000Z" }],
    ["ignored", { outcome: "ignored", processed_at: "2026-12-18T00:00:00.000Z" }],
    ["in flight (NULL)", { outcome: null, processed_at: null }],
  ] as const)("a row %s is not run again: 200, the row unchanged", async (_name, fields) => {
    seed(DEPOSIT.id, fields);
    const before = { ...row(DEPOSIT.id) };
    expect(await post(DEPOSIT)).toEqual({ status: 200, body: "Duplicate or in-progress" });
    expect(h.handleDfyLinkCompleted).not.toHaveBeenCalled();
    expect(row(DEPOSIT.id)).toEqual(before);
  });

  it("a failed re-claim answers 500 so Stripe retries; nothing runs and the row stays unresolved", async () => {
    seed(DEPOSIT.id, { outcome: "unresolved", processing_error: "db down", retry_count: 1 });
    h.state.reclaimError = { message: "connection reset" };
    expect(await post(DEPOSIT)).toEqual({ status: 500, body: "Failed to record event" });
    expect(h.handleDfyLinkCompleted).not.toHaveBeenCalled();
    expect(row(DEPOSIT.id)).toMatchObject({ outcome: "unresolved", retry_count: 1 });
  });
});
