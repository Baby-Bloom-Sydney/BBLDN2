/**
 * The webhook's step for a marked PaymentIntent (plan 07 R8, §0.9–0.10). One call to `bill_record_result` with the
 * intent's id and Stripe's amount:
 *   succeeded → paid (applied); requires_payment_method → failed + reason (applied), never an email;
 *   a result already recorded → ignored; an unknown intent, a wrong amount or any other reply → throws, so the route
 *   marks the event unresolved and Stripe retries. Nothing here writes a table.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const mail = vi.hoisted(() => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/email/resend", () => ({ sendEmail: mail.sendEmail }));

import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { BALANCE_MARKER } from "./marker";
import { recordBalanceIntent } from "./record";

const BILL = "b0700000-0000-4000-8000-000000000011";
const PARENT = "b0700000-0000-4000-8000-000000000211";

let fake: FakeAdmin;
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mail.sendEmail.mockReset();
  fake = fakeAdmin();
});

function intent(over: Record<string, unknown>): Stripe.PaymentIntent {
  return {
    id: "pi_b07_1", object: "payment_intent", amount: 79_000, amount_received: 0, currency: "gbp",
    status: "requires_payment_method", last_payment_error: null, metadata: { [BALANCE_MARKER]: BILL, user_id: PARENT },
    ...over,
  } as unknown as Stripe.PaymentIntent;
}

const answer = (data: unknown) => {
  fake.rpcResults.bill_record_result = { data, error: null };
};

describe("recordBalanceIntent — succeeded", () => {
  it("sends the amount Stripe received; paid → applied", async () => {
    answer({ status: "paid", parent_user_id: PARENT });
    const outcome = await recordBalanceIntent(fake.client, intent({ status: "succeeded", amount_received: 79_000 }));
    expect(outcome).toBe("applied");
    expect(fake.rpcCalls).toEqual([
      { fn: "bill_record_result", args: { p_payment_intent: "pi_b07_1", p_outcome: "succeeded", p_amount: 79_000, p_reason: null } },
    ]);
    expect(fake.ops).toEqual([]);
  });

  it("a replay of a paid bill → ignored", async () => {
    answer({ status: "already" });
    expect(await recordBalanceIntent(fake.client, intent({ status: "succeeded", amount_received: 79_000 }))).toBe("ignored");
  });
});

describe("recordBalanceIntent — failed", () => {
  it.each([
    ["authentication_required", "authentication_required"],
    ["card_declined", "card_declined"],
    ["expired_card", "card_declined"],
    [undefined, "card_declined"],
  ])("last_payment_error.code %s → reason %s, the intent's amount", async (code, reason) => {
    answer({ status: "failed", parent_user_id: PARENT });
    const error = code === undefined ? null : { code, type: "card_error", message: "Olivia's card" };
    const outcome = await recordBalanceIntent(fake.client, intent({ last_payment_error: error }));
    expect(outcome).toBe("applied");
    expect(fake.rpcCalls[0]).toEqual({
      fn: "bill_record_result",
      args: { p_payment_intent: "pi_b07_1", p_outcome: "failed", p_amount: 79_000, p_reason: reason },
    });
  });

  it("a second failure event for the same bill → ignored", async () => {
    answer({ status: "already" });
    expect(await recordBalanceIntent(fake.client, intent({}))).toBe("ignored");
  });

  it("never sends an email, on any reply", async () => {
    for (const data of [{ status: "failed", parent_user_id: PARENT }, { status: "paid", parent_user_id: PARENT }, { status: "already" }]) {
      answer(data);
      await recordBalanceIntent(fake.client, intent({}));
    }
    expect(mail.sendEmail).not.toHaveBeenCalled();
  });
});

describe("recordBalanceIntent — unresolved (throws, nothing written)", () => {
  it.each([
    [{ status: "unknown_intent" }, /unknown_intent/],
    [{ status: "amount_mismatch", due_pence: 79_000 }, /amount_mismatch/],
    [{ status: "invalid" }, /invalid/],
    [{ status: "something_else" }, /error/],
  ])("%j", async (reply, message) => {
    answer(reply);
    await expect(recordBalanceIntent(fake.client, intent({ status: "succeeded", amount_received: 70_000 }))).rejects.toThrow(message);
    expect(fake.ops).toEqual([]);
  });

  it("an RPC error throws", async () => {
    fake.rpcResults.bill_record_result = { data: null, error: { message: "timeout", code: "57014" } };
    await expect(recordBalanceIntent(fake.client, intent({}))).rejects.toThrow(/error/);
  });

  it.each(["processing", "requires_action", "requires_confirmation", "requires_capture", "canceled"])(
    "status %s is not a result: throws before any call",
    async (status) => {
      await expect(recordBalanceIntent(fake.client, intent({ status }))).rejects.toThrow(/status/);
      expect(fake.rpcCalls).toEqual([]);
    },
  );

  it("the thrown message carries no family detail", async () => {
    answer({ status: "unknown_intent" });
    const thrown = await recordBalanceIntent(fake.client, intent({ last_payment_error: { code: "card_declined", message: "Olivia's card" } })).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).not.toMatch(/Olivia|pi_b07_1|b0700000/);
  });
});
