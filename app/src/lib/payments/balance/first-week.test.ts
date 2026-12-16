/**
 * The placement hook (plan 07 R9, §0.1–0.2, §6): flag off → nothing at all. Flag on → the bill's first-week line
 * (`bill_add_first_week`, today's terms); on `created`, the estimate email once (`bill_mark_estimate_sent` claims it
 * first). Every read is checked and the email built before the claim, so neither burns it. It catches and logs everything
 * and never throws.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mail = vi.hoisted(() => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/email/resend", () => ({ sendEmail: mail.sendEmail }));

import { SITE_NAME } from "@/lib/constants";
import { fakeAdmin, type FakeAdmin, type Op } from "@/lib/payments/fake-admin.test-util";
import { onPlacement } from "./first-week";
import { currentTerms } from "./terms";

const PLACEMENT = "b0700000-0000-4000-8000-000000000411";
const PARENT_ROW = "b0700000-0000-4000-8000-000000000311";
const PARENT = "b0700000-0000-4000-8000-000000000211";
const NANNY = "b0700000-0000-4000-8000-000000000101";
const NANNY_USER = "b0700000-0000-4000-8000-000000000901";
const POSITION = "b0700000-0000-4000-8000-000000000511";
const LINE = "b0700000-0000-4000-8000-000000000601";

const FAMILY_PROFILE = { first_name: "Olivia", email: "olivia@example.test" };
const NANNY_PROFILE = { first_name: "Sophie", last_name: "Taylor" };

function profiles(family: unknown = FAMILY_PROFILE, nanny: unknown = NANNY_PROFILE) {
  return (op: Op) => (op.filters.some(([, col, v]) => col === "user_id" && v === PARENT) ? family : op.filters.some(([, , v]) => v === NANNY_USER) ? nanny : null);
}

let fake: FakeAdmin;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  log.mockClear();
  mail.sendEmail.mockReset();
  mail.sendEmail.mockResolvedValue({ success: true, messageId: "m1" });
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  fake = fakeAdmin({
    nanny_placements: { id: PLACEMENT, parent_id: PARENT_ROW, nanny_id: NANNY, position_id: POSITION, start_date: "2027-02-08" },
    parents: { user_id: PARENT },
    nannies: { user_id: NANNY_USER },
    nanny_positions: { hours_per_week: 25 },
    parent_subscriptions: { deposit_pence: 15_000, deposit_paid_at: "2027-01-10T10:00:00+00:00", deposit_refunded_at: null },
    user_profiles: profiles(),
  });
  fake.rpcResults.bill_add_first_week = {
    data: { status: "created", line_id: LINE, fee_pence: 150_000, flat_hourly_pence: 2_000, max_hours: 37.5 }, error: null,
  };
  fake.rpcResults.bill_mark_estimate_sent = { data: { status: "claimed" }, error: null };
});
afterEach(() => vi.unstubAllEnvs());

/** A case's reads and read errors, put on the fake before the call. */
type Setup = { readonly reads?: Record<string, unknown>; readonly readErrors?: FakeAdmin["readErrors"] };

const fns = () => fake.rpcCalls.map((c) => c.fn);
const logged = () => JSON.stringify(log.mock.calls);

describe("onPlacement — the flag", () => {
  it.each([undefined, "", "false", "1", "TRUE"])("flag %s → nothing is read, called or sent", async (flag) => {
    vi.unstubAllEnvs();
    if (flag !== undefined) vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", flag);
    await onPlacement(fake.client, PLACEMENT);
    expect(fake.ops).toEqual([]);
    expect(fake.rpcCalls).toEqual([]);
    expect(mail.sendEmail).not.toHaveBeenCalled();
  });
});

describe("onPlacement — created: the line and the estimate email", () => {
  it("adds the first-week line with today's terms, claims the email, then sends it once", async () => {
    await onPlacement(fake.client, PLACEMENT);
    const t = currentTerms();
    expect(fake.rpcCalls[0]).toEqual({
      fn: "bill_add_first_week",
      args: { p_parent: PARENT, p_placement: PLACEMENT, p_fee_pence: t.feePence, p_flat_hourly_pence: t.flatHourlyPence, p_max_hours: t.maxHours },
    });
    expect(fns()).toEqual(["bill_add_first_week", "bill_mark_estimate_sent"]);
    expect(fake.rpcCalls[1].args).toEqual({ p_parent: PARENT });
    expect(mail.sendEmail).toHaveBeenCalledTimes(1);
    const sent = mail.sendEmail.mock.calls[0][0];
    expect(sent).toMatchObject({ to: "olivia@example.test", subject: `Your estimated ${SITE_NAME} bill`, emailType: "balance_estimate", recipientUserId: PARENT });
    expect(sent.html).toContain("Hi Olivia,");
    expect(sent.html).toContain("Sophie Taylor starts with you on Monday 8 February.");
    expect(sent.html).toContain("Balance (estimate): about £850.00");
  });

  it("reads her placement, family, nanny, position and deposit — and writes no table", async () => {
    await onPlacement(fake.client, PLACEMENT);
    const read = (t: string) => fake.ops.find((o) => o.table === t);
    expect(read("nanny_placements")?.filters).toContainEqual(["eq", "id", PLACEMENT]);
    expect(read("parents")?.filters).toContainEqual(["eq", "id", PARENT_ROW]);
    expect(read("nannies")?.filters).toContainEqual(["eq", "id", NANNY]);
    expect(read("nanny_positions")?.filters).toContainEqual(["eq", "id", POSITION]);
    expect(read("parent_subscriptions")?.filters).toContainEqual(["eq", "parent_user_id", PARENT]);
    expect(fake.ops.every((o) => o.kind === "select")).toBe(true);
  });

  it("the email uses the bill's own terms from the reply", async () => {
    fake.rpcResults.bill_add_first_week = {
      data: { status: "created", line_id: LINE, fee_pence: 160_000, flat_hourly_pence: 2_200, max_hours: "30" }, error: null,
    };
    await onPlacement(fake.client, PLACEMENT);
    const html = mail.sendEmail.mock.calls[0][0].html as string;
    expect(html).toContain("Placement fee: £1,600.00");
    expect(html).toContain("25 hrs × £22.00");
  });

  it("no position, or no hours on it → the no-hours email", async () => {
    fake.reads.nanny_placements = { id: PLACEMENT, parent_id: PARENT_ROW, nanny_id: NANNY, position_id: null, start_date: "2027-02-08" };
    await onPlacement(fake.client, PLACEMENT);
    expect(fake.ops.some((o) => o.table === "nanny_positions")).toBe(false);
    fake.reads.nanny_placements = { id: PLACEMENT, parent_id: PARENT_ROW, nanny_id: NANNY, position_id: POSITION, start_date: "2027-02-08" };
    fake.reads.nanny_positions = { hours_per_week: null };
    await onPlacement(fake.client, PLACEMENT);
    for (const [call] of mail.sendEmail.mock.calls) {
      expect(call.html).toContain("Your first week comes off your bill once Sophie's first-week invoice is in.");
      expect(call.html).not.toContain("about");
    }
    expect(mail.sendEmail).toHaveBeenCalledTimes(2);
  });

  it("no first name → Hello,; no deposit → no deposit line", async () => {
    fake.reads.user_profiles = profiles({ first_name: "", email: "olivia@example.test" });
    fake.reads.parent_subscriptions = { deposit_pence: null, deposit_paid_at: null, deposit_refunded_at: null };
    await onPlacement(fake.client, PLACEMENT);
    const html = mail.sendEmail.mock.calls[0][0].html as string;
    expect(html).toContain("Hello,");
    expect(html).not.toContain("Deposit paid");
  });
});

describe("onPlacement — no email", () => {
  it.each([
    [{ status: "exists", line_id: LINE }],
    [{ status: "confirmed", confirmed_placement_id: PLACEMENT }],
    [{ status: "not_dfy" }],
  ])("%j → no claim, no email, nothing logged", async (reply) => {
    fake.rpcResults.bill_add_first_week = { data: reply, error: null };
    await onPlacement(fake.client, PLACEMENT);
    expect(fns()).toEqual(["bill_add_first_week"]);
    expect(mail.sendEmail).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid", { data: { status: "invalid" }, error: null }],
    ["an RPC error", { data: null, error: { message: "timeout", code: "57014" } }],
  ])("%s → logged, no claim, no email", async (_label, result) => {
    fake.rpcResults.bill_add_first_week = result;
    await onPlacement(fake.client, PLACEMENT);
    expect(fns()).toEqual(["bill_add_first_week"]);
    expect(mail.sendEmail).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
  });

  it("an email that can't be built → not claimed, not sent; logged", async () => {
    fake.rpcResults.bill_add_first_week = {
      data: { status: "created", line_id: LINE, fee_pence: 150_000, flat_hourly_pence: 2_000, max_hours: 24.3 }, error: null,
    };
    await onPlacement(fake.client, PLACEMENT);
    expect(fns()).toEqual(["bill_add_first_week"]);
    expect(mail.sendEmail).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
  });

  it("the email already claimed → not sent again", async () => {
    fake.rpcResults.bill_mark_estimate_sent = { data: { status: "already" }, error: null };
    await onPlacement(fake.client, PLACEMENT);
    expect(mail.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    ["no email address", { reads: { user_profiles: profiles({ first_name: "Olivia", email: null }) } }],
    ["no family profile", { reads: { user_profiles: profiles(null) } }],
    ["no nanny name", { reads: { user_profiles: profiles(FAMILY_PROFILE, { first_name: " ", last_name: "Taylor" }) } }],
    ["no start date", { reads: { nanny_placements: { id: PLACEMENT, parent_id: PARENT_ROW, nanny_id: NANNY, position_id: POSITION, start_date: null } } }],
    ["a failed deposit read", { readErrors: { parent_subscriptions: { message: "Olivia", code: "57014" } } }],
    ["a failed position read", { readErrors: { nanny_positions: { message: "x", code: "57014" } } }],
    ["a failed nanny read", { readErrors: { nannies: { message: "x", code: "57014" } } }],
    ["a position row that doesn't fit", { reads: { nanny_positions: { hours_per_week: "25" } } }],
  ])("%s → the line stands, the email isn't claimed or sent; logged by code", async (_label: string, setup: Setup) => {
    Object.assign(fake.reads, setup.reads ?? {});
    Object.assign(fake.readErrors, setup.readErrors ?? {});
    await onPlacement(fake.client, PLACEMENT);
    expect(fns()).toEqual(["bill_add_first_week"]);
    expect(mail.sendEmail).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
    expect(logged()).not.toMatch(/Olivia|olivia@/);
  });

  it.each([
    ["the placement can't be read", { readErrors: { nanny_placements: { message: "x", code: "57014" } } }],
    ["the placement is missing", { reads: { nanny_placements: null } }],
    ["the family row is missing", { reads: { parents: null } }],
  ])("%s → nothing called; logged", async (_label: string, setup: Setup) => {
    Object.assign(fake.reads, setup.reads ?? {});
    Object.assign(fake.readErrors, setup.readErrors ?? {});
    await onPlacement(fake.client, PLACEMENT);
    expect(fake.rpcCalls).toEqual([]);
    expect(log).toHaveBeenCalled();
  });

  it("a bad placement id → nothing read", async () => {
    await onPlacement(fake.client, "nope");
    expect(fake.ops).toEqual([]);
    expect(log).toHaveBeenCalled();
  });
});

describe("onPlacement — never throws", () => {
  it("a send that fails is logged", async () => {
    mail.sendEmail.mockResolvedValue({ success: false, error: "provider down" });
    await expect(onPlacement(fake.client, PLACEMENT)).resolves.toBeUndefined();
    expect(logged()).toContain("send_failed");
  });

  it("a send that throws is caught", async () => {
    mail.sendEmail.mockRejectedValue(new Error("network"));
    await expect(onPlacement(fake.client, PLACEMENT)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
  });

  it("a client that throws is caught", async () => {
    const throwing = { from: () => { throw new Error("boom"); }, rpc: () => { throw new Error("boom"); } } as unknown as FakeAdmin["client"];
    await expect(onPlacement(throwing, PLACEMENT)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
  });
});
