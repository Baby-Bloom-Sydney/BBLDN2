/**
 * `/balance/<code>/done`, where the page (or a redirecting method) lands after paying (plan 07 row `done/page.tsx`;
 * handoff 1; 07b §10 item 6; ledger B07 07c C8). The switch first (off → 404 before any read); the code proven (the real
 * `proveBalanceCode` on a fake admin); then `readPayDone` (mocked), which reads the stored intent from Stripe and
 * records what Stripe says:
 *  - done → "Payment received. Thank you."; processing → "We're confirming your payment.";
 *  - back (not paid yet) → back to `/balance/<code>`; invalid → the invalid page; error → not available.
 * Stripe's query values on the way back (`payment_intent`, its secret) are never read: the bill comes from the code.
 */
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FakeAdmin } from "@/lib/payments/fake-admin.test-util";

const h = vi.hoisted(() => ({
  fake: null as FakeAdmin | null,
  clients: 0,
  clientThrows: false,
  notFound: vi.fn(),
  redirect: vi.fn(),
  readPayDone: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    h.notFound();
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    h.redirect(url);
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    h.clients += 1;
    if (h.clientThrows) throw new Error("no credentials for olivia@gmail.com");
    return h.fake!.client;
  },
}));
vi.mock("@/lib/payments/balance/pay-page", () => ({ readPayDone: h.readPayDone }));

import { PAY_COPY } from "@/lib/payments/balance/page-copy";
import { isBalanceFamilyProof } from "@/lib/payments/balance/proof";
import { fakeAdmin } from "@/lib/payments/fake-admin.test-util";
import BalanceDonePage, { dynamic } from "./page";

const PARENT = "b0700000-0000-4000-8000-0000000000e1";
const BILL = "f0700000-0000-4000-8000-0000000000e1";
const CODE = "Dn0_-".repeat(8) + "abc";

const row = (over: Record<string, unknown> = {}) => ({
  id: BILL, parent_user_id: PARENT, bill_charge_state: "failed", bill_paid_at: null, bill_due_pence: 79_000,
  bill_stripe_payment_intent_id: "pi_TEST07cdone", bill_tax_calculation_id: "taxcalc_TEST07cdone",
  bill_tax_calculation_expires_at: "2027-03-16T09:00:00+00:00", bill_confirmed_placement_id: null, ...over,
});
type Search = Record<string, string | string[] | undefined>;
const RETURN: Search = { payment_intent: "pi_SOMEONE_ELSE", payment_intent_client_secret: "pi_SOMEONE_ELSE_secret_x", redirect_status: "succeeded" };

async function show(code: string = CODE, searchParams: Search = RETURN) {
  render(await BalanceDonePage({ params: { code }, searchParams }));
}
const heading = () => screen.getByRole("heading", { level: 1 });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.fake = fakeAdmin({ parent_subscriptions: row() });
  h.clients = 0;
  h.clientThrows = false;
  h.notFound.mockReset();
  h.redirect.mockReset();
  h.readPayDone.mockReset().mockResolvedValue({ kind: "done" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("/balance/<code>/done — the switch", () => {
  it("is rendered per request", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it.each(["", "false", "TRUE", "1"])("switch %j → 404 before the admin client or any read", async (value) => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", value);
    await expect(BalanceDonePage({ params: { code: CODE }, searchParams: RETURN })).rejects.toThrow("NEXT_NOT_FOUND");
    expect([h.clients, h.fake!.ops.length]).toEqual([0, 0]);
    expect(h.readPayDone).not.toHaveBeenCalled();
  });
});

describe("/balance/<code>/done — the code", () => {
  it("malformed → the invalid page, with no read", async () => {
    await show(CODE.slice(3));
    expect(heading()).toHaveTextContent(PAY_COPY.invalid);
    expect(h.fake!.ops).toHaveLength(0);
    expect(h.readPayDone).not.toHaveBeenCalled();
  });

  it("unknown or replaced → the invalid page", async () => {
    h.fake!.reads.parent_subscriptions = null;
    await show();
    expect(heading()).toHaveTextContent(PAY_COPY.invalid);
    expect(h.readPayDone).not.toHaveBeenCalled();
  });

  it("a failed proof read → not available", async () => {
    h.fake!.readErrors.parent_subscriptions = { message: "boom" };
    await show();
    expect(heading()).toHaveTextContent(PAY_COPY.unavailable);
  });

  it("asks with the proof and bill of THIS code only; Stripe's query values are not read", async () => {
    await show();
    expect(h.readPayDone).toHaveBeenCalledTimes(1);
    const args = h.readPayDone.mock.calls[0];
    expect(args).toHaveLength(3);
    expect(isBalanceFamilyProof(args[1])).toBe(true);
    expect(args[2]).toMatchObject({ billId: BILL, paymentIntentId: "pi_TEST07cdone" });
    expect(JSON.stringify(args)).not.toContain("SOMEONE_ELSE");
  });
});

describe("/balance/<code>/done — what Stripe says", () => {
  it.each([
    ["done", PAY_COPY.done],
    ["processing", PAY_COPY.confirming],
    ["invalid", PAY_COPY.invalid],
    ["error", PAY_COPY.unavailable],
  ])("%s → %j", async (kind, line) => {
    h.readPayDone.mockResolvedValue({ kind });
    await show();
    expect(heading()).toHaveTextContent(line);
    expect(h.redirect).not.toHaveBeenCalled();
  });

  it("not paid yet (back) → back to the payment page for this code", async () => {
    h.readPayDone.mockResolvedValue({ kind: "back" });
    await expect(BalanceDonePage({ params: { code: CODE }, searchParams: RETURN })).rejects.toThrow("NEXT_REDIRECT");
    expect(h.redirect).toHaveBeenCalledWith(`/balance/${CODE}`);
  });

  it("a read that throws → not available, logged by the page's name only", async () => {
    h.readPayDone.mockRejectedValue(new Error("boom"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await show();
    expect(heading()).toHaveTextContent(PAY_COPY.unavailable);
    expect(JSON.stringify(log.mock.calls)).not.toContain(CODE);
  });

  it("a client that can't be made → not available", async () => {
    h.clientThrows = true;
    await show();
    expect(heading()).toHaveTextContent(PAY_COPY.unavailable);
  });
});
