/**
 * Brief 07 (plan 07 row B9, R1, §8): the dossier reads the family's bill (`readBillView`: the Stripe check, then the
 * panel) only while DFY_SAVED_CARD_BALANCE_ENABLED is on, with an admin proof, and hands the header the switch, the
 * read and the time it used. Off → no proof asked for, no read, the switch off and no bill prop (today's panel).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({
  proofs: 0,
  reads: [] as unknown[][],
  proof: { kind: "admin_proof", userId: "admin-1" } as object | null,
  read: { status: "ok", view: { panel: { parentUserId: "p1" } } } as unknown,
  headerProps: null as Record<string, unknown> | null,
}));

function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "limit", "returns", "not", "in"]) b[m] = () => b;
  b.maybeSingle = async () => ({ data: null, error: null });
  b.single = async () => ({ data: null, error: null });
  b.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, table }).then(resolve);
  return b;
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (table: string) => builder(table) }) }));
vi.mock("@/lib/admin/require-admin", () => ({ requireAdmin: async () => ({ userId: "admin-1", error: null }) }));
vi.mock("@/lib/admin/getAdminUserData", () => ({ getAdminUserData: async () => null }));
vi.mock("@/lib/cohorts/read", () => ({ readCurrentCohortSummary: async () => ({ kind: "not_set_up" }) }));
vi.mock("@/lib/calls/admin-proof", () => ({
  proveAdmin: async () => {
    seen.proofs += 1;
    return seen.proof;
  },
}));
vi.mock("@/lib/payments/balance/view", () => ({
  readBillView: async (...args: unknown[]) => {
    seen.reads.push(args);
    return seen.read;
  },
}));
vi.mock("@/lib/deposit/panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/deposit/panel")>()),
  readDepositPanel: async () => ({ ok: false, status: "error" }),
}));
vi.mock("./SubscriptionDetailHeader", () => ({ SubscriptionDetailHeader: () => null }));
vi.mock("./SubscriptionStatsGrid", () => ({ SubscriptionStatsGrid: () => null }));
vi.mock("./SubscriptionTimeline", () => ({ SubscriptionTimeline: () => null }));

beforeEach(() => {
  seen.proofs = 0;
  seen.reads = [];
  seen.proof = { kind: "admin_proof", userId: "admin-1" };
  seen.read = { status: "ok", view: { panel: { parentUserId: "p1" } } };
  seen.headerProps = null;
  vi.stubEnv("DEPOSIT_LINK_ENABLED", "");
  vi.stubEnv("COHORTS_ENABLED", "");
});
afterEach(() => vi.unstubAllEnvs());

async function renderPage() {
  const { default: Page } = await import("./page");
  const tree = await Page({ params: { userId: "p1" } });
  const children = (tree as { props: { children: Array<{ props?: Record<string, unknown> } | null> } }).props.children;
  seen.headerProps = children.find((c) => c?.props && "parentIsTestUser" in c.props)?.props ?? null;
  return tree;
}

describe("admin subscription dossier — the Bill panel", () => {
  it.each([["unset", ""], ["not the literal true", "yes"], ["TRUE", "TRUE"]])("off (%s): no proof, no read, the switch off, no bill", async (_name, value) => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", value);
    expect(await renderPage()).toBeTruthy();
    expect(seen.proofs).toBe(0);
    expect(seen.reads).toEqual([]);
    expect(seen.headerProps?.balanceOn).toBe(false);
    expect(seen.headerProps?.bill ?? null).toBeNull();
  });

  it("on: one proof, one read of this family's bill with it, handed on with the time used", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    await renderPage();
    expect(seen.proofs).toBe(1);
    expect(seen.reads).toHaveLength(1);
    const [proof, admin, parentUserId, now] = seen.reads[0];
    expect(proof).toBe(seen.proof);
    expect(admin).toEqual(expect.objectContaining({ from: expect.any(Function) }));
    expect(parentUserId).toBe("p1");
    expect(now).toBeInstanceOf(Date);
    expect(seen.headerProps?.balanceOn).toBe(true);
    expect(seen.headerProps?.bill).toEqual({ result: seen.read, nowMs: (now as Date).getTime() });
  });

  it("on, a failed read: handed on as it is (the panel's 'couldn't load')", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    seen.read = { status: "error" };
    await renderPage();
    expect((seen.headerProps?.bill as { result: unknown }).result).toEqual({ status: "error" });
  });

  it("on, but no admin proof: no read, and no bill", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    seen.proof = null;
    await renderPage();
    expect(seen.proofs).toBe(1);
    expect(seen.reads).toEqual([]);
    expect(seen.headerProps?.balanceOn).toBe(true);
    expect(seen.headerProps?.bill ?? null).toBeNull();
  });

  it("on with the deposit switch on too: one proof serves both reads", async () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    vi.stubEnv("DEPOSIT_LINK_ENABLED", "true");
    vi.stubEnv("COHORTS_ENABLED", "true");
    await renderPage();
    expect(seen.proofs).toBe(1);
    expect(seen.reads).toHaveLength(1);
  });
});
