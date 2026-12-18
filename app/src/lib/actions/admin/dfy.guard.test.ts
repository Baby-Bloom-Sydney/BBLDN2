/**
 * Brief 09 §0.1, §9.4 (plan 09 step 4) — the admin's payment link on production in test mode.
 *
 * `dfy.test.ts` replaces the whole Stripe client. This file keeps the real client module, so its production rule
 * runs, and replaces only the `stripe` package's constructor with a spy: on production with `STRIPE_MODE=test`,
 * `createDfyPaymentLink` returns its existing error result, no client is built and no Checkout session is made.
 * The log names `STRIPE_MODE` and carries no key. Preview and a laptop make the link as today.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRICES } from "@/config/prices";
import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { __resetStripeClientForTests } from "@/lib/stripe/client";

const h = vi.hoisted(() => ({
  fake: null as unknown as FakeAdmin,
  built: vi.fn(),
  sessionsCreate: vi.fn(),
  customersCreate: vi.fn(),
}));

vi.mock("stripe", () => ({
  default: class FakeStripe {
    readonly checkout = { sessions: { create: h.sessionsCreate } };
    readonly customers = { create: h.customersCreate };
    constructor(...args: unknown[]) {
      h.built(...args);
    }
  },
}));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => ({ userId: "admin-1", error: null }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.fake.client }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createDfyPaymentLink } from "./dfy";

const PARENT = "11111111-1111-4111-8111-111111111111";
const LINK_URL = "https://checkout.stripe.com/c/pay/cs_test_1";
const KEY_TEXT = /[sr]k_(test|live)_/;

/** No row yet (the customer is made first), or a row that already has one (the session is the first Stripe call). */
const ROWS = [
  ["a family with no row yet", null],
  ["a family whose row has a customer", { id: "s1", deposit_paid_at: null, stripe_customer_id: "cus_1", bill_paid_at: null }],
] as const;

let log: ReturnType<typeof vi.spyOn>;

function settings(vercelEnv: string | undefined, mode: string, key: string): void {
  vi.stubEnv("VERCEL_ENV", vercelEnv);
  vi.stubEnv("STRIPE_MODE", mode);
  vi.stubEnv("STRIPE_SECRET_KEY", key);
}

beforeEach(() => {
  __resetStripeClientForTests();
  vi.stubEnv("DEPOSIT_LINK_ENABLED", undefined);
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", undefined);
  for (const fn of [h.built, h.sessionsCreate, h.customersCreate]) fn.mockReset();
  h.sessionsCreate.mockResolvedValue({ id: "cs_test_1", url: LINK_URL });
  h.customersCreate.mockResolvedValue({ id: "cus_new_1" });
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  __resetStripeClientForTests();
});

describe("createDfyPaymentLink — production refuses test-mode Stripe (brief 09)", () => {
  it.each(ROWS)("production + STRIPE_MODE=test, %s → the existing error result, no client, no session", async (_why, row) => {
    h.fake = fakeAdmin({ parent_subscriptions: row, user_profiles: { email: "parent@example.com" } });
    settings("production", "test", "sk_test_x");
    const res = await createDfyPaymentLink(PARENT, "deposit");
    expect(res).toEqual({ success: false, error: "stripe_error" });
    expect(h.built).not.toHaveBeenCalled();
    expect(h.customersCreate).not.toHaveBeenCalled();
    expect(h.sessionsCreate).not.toHaveBeenCalled();
    const logged = log.mock.calls.map((args: unknown[]) => args.map(String).join(" ")).join("\n");
    expect(logged).toContain("STRIPE_MODE");
    expect(logged).not.toMatch(KEY_TEXT);
  });

  it.each([
    ["preview", "test", "sk_test_x"],
    [undefined, "test", "sk_test_x"],
    ["production", "live", "rk_live_x"],
  ])("VERCEL_ENV=%s + STRIPE_MODE=%s → the client is built once and the link is made", async (vercelEnv, mode, key) => {
    h.fake = fakeAdmin({ parent_subscriptions: null, user_profiles: { email: "parent@example.com" } });
    settings(vercelEnv, mode, key);
    const res = await createDfyPaymentLink(PARENT, "deposit");
    expect(res).toEqual({ success: true, data: { url: LINK_URL, pence: PRICES.dfy.depositPence } });
    expect(h.built).toHaveBeenCalledTimes(1);
    expect(h.built.mock.calls[0][0]).toBe(key);
    expect(h.sessionsCreate).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });
});
