/**
 * `/balance/<code>`, the family's payment page (plan 07 row `[code]/page.tsx`, §5d wording D; ledger B07 07c C5, §2).
 * The switch first (off → 404 before any read); then the code, proven on every request (the real `proveBalanceCode`
 * on a fake admin): malformed → the invalid page with no read; unknown → the invalid page; a failed proof read →
 * "Payment is not available right now". Then `readPayPage` (mocked): paid → "This bill is already paid. Thank you.";
 * processing → "We're confirming your payment."; invalid or closed → the invalid page; error → not available. A bill to
 * pay → the publishable key (missing → not available), then the client with the code, the key, the secret and the
 * worded lines — and nothing else: no bill, customer, card or intent id.
 */
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FakeAdmin } from "@/lib/payments/fake-admin.test-util";

const h = vi.hoisted(() => ({
  fake: null as FakeAdmin | null,
  clients: 0,
  clientThrows: false,
  notFound: vi.fn(),
  readPayPage: vi.fn(),
  readPublishableKey: vi.fn(),
  clientProps: [] as Array<Record<string, unknown>>,
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    h.notFound();
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    h.clients += 1;
    if (h.clientThrows) throw new Error("no credentials for olivia@gmail.com");
    return h.fake!.client;
  },
}));
vi.mock("@/lib/payments/balance/pay-page", () => ({ readPayPage: h.readPayPage }));
vi.mock("@/lib/payments/balance/publishable-key", () => ({ readPublishableKey: h.readPublishableKey }));
vi.mock("./BalancePayClient", () => ({
  BalancePayClient: (props: Record<string, unknown>) => {
    h.clientProps.push(props);
    return <div data-testid="balance-client" />;
  },
}));

import { amountLine, finalBillLine, PAY_COPY, payButton, savedCardButton } from "@/lib/payments/balance/page-copy";
import { isBalanceFamilyProof } from "@/lib/payments/balance/proof";
import { fakeAdmin } from "@/lib/payments/fake-admin.test-util";
import BalanceCodePage, { dynamic } from "./page";

const PARENT = "b0700000-0000-4000-8000-0000000000d1";
const BILL = "f0700000-0000-4000-8000-0000000000d1";
const PLACEMENT = "e0700000-0000-4000-8000-0000000000d1";
const CODE = "Pg0_-".repeat(8) + "abc";
const KEY = "pk_test_page07c";
const SECRET = "pi_TEST07cpage_secret_TEST";
const DUE = 79_000;
const CARD = { brand: "visa", last4: "4242" };

const row = (over: Record<string, unknown> = {}) => ({
  id: BILL, parent_user_id: PARENT, bill_charge_state: "failed", bill_paid_at: null, bill_due_pence: DUE,
  bill_stripe_payment_intent_id: "pi_TEST07cpage", bill_tax_calculation_id: "taxcalc_TEST07cpage",
  bill_tax_calculation_expires_at: "2027-03-16T09:00:00+00:00", bill_confirmed_placement_id: PLACEMENT, ...over,
});
const PAY = { kind: "pay", clientSecret: SECRET, duePence: DUE, card: CARD, nannyFirstName: "Sophie" };

async function show(code: string = CODE) {
  render(await BalanceCodePage({ params: { code } }));
}
const heading = () => screen.getByRole("heading", { level: 1 });
const writes = () => h.fake!.ops.filter((o) => o.kind !== "select");

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.fake = fakeAdmin({ parent_subscriptions: row() });
  h.clients = 0;
  h.clientThrows = false;
  h.clientProps = [];
  h.notFound.mockReset();
  h.readPayPage.mockReset().mockResolvedValue(PAY);
  h.readPublishableKey.mockReset().mockReturnValue({ ok: true, key: KEY });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("/balance/<code> — the switch", () => {
  it("is rendered per request", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it.each(["", "false", "TRUE", "1"])("switch %j → 404 before the admin client, the proof or any read", async (value) => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", value);
    await expect(BalanceCodePage({ params: { code: CODE } })).rejects.toThrow("NEXT_NOT_FOUND");
    expect([h.clients, h.fake!.ops.length]).toEqual([0, 0]);
    expect(h.readPayPage).not.toHaveBeenCalled();
    expect(h.readPublishableKey).not.toHaveBeenCalled();
  });
});

describe("/balance/<code> — the code", () => {
  it.each([
    ["malformed", CODE.slice(2)],
    ["malformed (a + in it)", CODE.replace("_", "+")],
  ])("%s → the invalid page, with no read at all", async (_label, code) => {
    await show(code);
    expect(heading()).toHaveTextContent(PAY_COPY.invalid);
    expect(h.fake!.ops).toHaveLength(0);
    expect(h.readPayPage).not.toHaveBeenCalled();
  });

  it("unknown (or replaced) → the same invalid page; nothing written, nothing else read", async () => {
    h.fake!.reads.parent_subscriptions = null;
    await show();
    expect(heading()).toHaveTextContent(PAY_COPY.invalid);
    expect(writes()).toEqual([]);
    expect(h.readPayPage).not.toHaveBeenCalled();
    expect(screen.queryByTestId("balance-client")).toBeNull();
  });

  it("a failed proof read → not available", async () => {
    h.fake!.readErrors.parent_subscriptions = { message: "boom", code: "XX000" };
    await show();
    expect(heading()).toHaveTextContent(PAY_COPY.unavailable);
    expect(h.readPayPage).not.toHaveBeenCalled();
  });

  it("reads the page with the proof of THIS code, the proven bill and the time now", async () => {
    await show();
    const [admin, proof, bill, now] = h.readPayPage.mock.calls[0];
    expect(admin).toBe(h.fake!.client);
    expect(isBalanceFamilyProof(proof)).toBe(true);
    expect(proof).toMatchObject({ parentUserId: PARENT, billId: BILL });
    expect(bill).toMatchObject({ billId: BILL, duePence: DUE, chargeState: "failed" });
    expect(now).toBeInstanceOf(Date);
  });
});

describe("/balance/<code> — the bill's state", () => {
  it.each([
    ["paid", PAY_COPY.alreadyPaid],
    ["processing", PAY_COPY.confirming],
    ["invalid", PAY_COPY.invalid],
    ["error", PAY_COPY.unavailable],
  ])("%s → %j, with no key read and no client", async (kind, line) => {
    h.readPayPage.mockResolvedValue({ kind });
    await show();
    expect(heading()).toHaveTextContent(line);
    expect(h.readPublishableKey).not.toHaveBeenCalled();
    expect(screen.queryByTestId("balance-client")).toBeNull();
  });

  it("a bill to pay → the client with the code, the key, the secret and the worded lines, and nothing else", async () => {
    await show();
    expect(screen.getByTestId("balance-client")).toBeInTheDocument();
    expect(h.clientProps).toHaveLength(1);
    expect(h.clientProps[0]).toEqual({
      code: CODE,
      publishableKey: KEY,
      clientSecret: SECRET,
      amount: amountLine(DUE),
      payLabel: payButton(DUE),
      savedCardLabel: savedCardButton(DUE, CARD),
      finalBill: finalBillLine("Sophie"),
    });
    expect(h.clientProps[0].savedCardLabel).toBe(`Pay ${amountLine(DUE)} with Visa ending 4242`);
    expect(JSON.stringify(h.clientProps[0])).not.toMatch(new RegExp(`${BILL}|${PARENT}|${PLACEMENT}|pm_|cus_`));
  });

  it("no saved card and no nanny name → those two lines are null", async () => {
    h.readPayPage.mockResolvedValue({ ...PAY, card: null, nannyFirstName: null });
    await show();
    expect(h.clientProps[0]).toMatchObject({ savedCardLabel: null, finalBill: null });
  });

  it("a key that is missing or of the wrong mode → not available, with no client", async () => {
    h.readPublishableKey.mockReturnValue({ ok: false });
    await show();
    expect(heading()).toHaveTextContent(PAY_COPY.unavailable);
    expect(screen.queryByTestId("balance-client")).toBeNull();
  });
});

describe("/balance/<code> — a throw", () => {
  it("a client that can't be made → not available, logged by the page's name only (no code)", async () => {
    h.clientThrows = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await show();
    expect(heading()).toHaveTextContent(PAY_COPY.unavailable);
    expect(JSON.stringify(log.mock.calls)).not.toContain(CODE);
    expect(JSON.stringify(log.mock.calls)).not.toContain("olivia@gmail.com");
  });

  it("a page read that throws → not available", async () => {
    h.readPayPage.mockRejectedValue(new Error("boom"));
    await show();
    expect(heading()).toHaveTextContent(PAY_COPY.unavailable);
  });
});
