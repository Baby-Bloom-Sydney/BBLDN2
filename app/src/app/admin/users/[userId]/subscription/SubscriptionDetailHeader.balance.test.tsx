/**
 * Brief 07 (plan 07 row B8; brief §0.14, §4 "Retire", check 18): with the balance switch on, the Done-for-you panel
 * drops the "Balance after week 1" preset, its wages input and "Balance can be sent from", and shows the Bill panel;
 * the deposit block, the other presets and the access toggle stay. With it off the panel is exactly as today.
 * The Bill panel itself is `BalancePanel.test.tsx`'s.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/admin/dfy", () => ({ createDfyPaymentLink: vi.fn(), setFamilyAccess: vi.fn() }));
vi.mock("@/app/admin/users/UserDetailDrawer", () => ({ UserDetailDrawer: () => null }));
vi.mock("./DepositBlock", () => ({ DepositBlock: () => <div data-testid="deposit-block" /> }));
vi.mock("./BalancePanel", () => ({
  BalancePanel: ({ parentUserId, result, nowMs }: { parentUserId: string; result: { status: string }; nowMs: number }) => (
    <div data-testid="balance-panel">{`${parentUserId} ${result.status} ${nowMs}`}</div>
  ),
}));

import type { UserData } from "@/app/admin/users/page";
import type { ClientDepositPanelResult } from "@/lib/deposit/panel";
import type { ParentSubscriptionRow } from "./page";
import { SubscriptionDetailHeader } from "./SubscriptionDetailHeader";

const PARENT = { user_id: "b0700000-0000-4000-8000-000000000099", first_name: "Olivia", last_name: "Hartley", email: "o@example.test" } as unknown as UserData;
const SUB = {
  id: "f0700000-0000-4000-8000-000000000099", family_type: "dfy", status: "placed", stripe_customer_id: null, deposit_paid_at: "2027-02-03T10:00:00.000Z",
  placed_at: "2027-02-05T10:00:00.000Z", payment_due_at: "2099-02-15T00:00:00.000Z", bill_paid_at: null, access_toggled_on: null, access_toggle_reason: null,
} as unknown as ParentSubscriptionRow;
const NOW = Date.parse("2027-02-10T12:00:00.000Z");
const DEPOSIT = { ok: false, status: "error" } as unknown as ClientDepositPanelResult;

const renderWith = (extra: { balanceOn?: boolean; bill?: { result: { status: "ok" | "none" | "error" }; nowMs: number } | null }) =>
  render(
    <SubscriptionDetailHeader
      parentUserData={PARENT}
      parentIsTestUser={false}
      nannyUserData={null}
      sub={SUB}
      placementWagesPence={50_000}
      deposit={DEPOSIT}
      {...(extra as object)}
    />,
  );

const balancePreset = () => screen.queryByRole("button", { name: /^Balance after week 1/ });

describe("the Bill panel in the Done-for-you panel", () => {
  it.each([[{}], [{ balanceOn: false }], [{ balanceOn: false, bill: { result: { status: "error" as const }, nowMs: NOW } }]])(
    "switch off (%o): today's preset, wages input and 'Balance can be sent from'; no Bill panel",
    (extra) => {
      renderWith(extra);
      expect(balancePreset()).toBeInTheDocument();
      expect(screen.getByLabelText("First week's wages in pounds")).toBeInTheDocument();
      expect(screen.getByText(/^Balance can be sent from/)).toBeInTheDocument();
      expect(screen.queryByTestId("balance-panel")).toBeNull();
    },
  );

  it.each(["ok", "error"] as const)("switch on (read %s): no balance preset, wages input or due line; the Bill panel with the server's time", (status) => {
    renderWith({ balanceOn: true, bill: { result: { status }, nowMs: NOW } });
    expect(balancePreset()).toBeNull();
    expect(screen.queryByLabelText("First week's wages in pounds")).toBeNull();
    expect(screen.queryByText(/^Balance can be sent from/)).toBeNull();
    expect(screen.getByTestId("balance-panel")).toHaveTextContent(`${PARENT.user_id} ${status} ${NOW}`);
  });

  it("switch on, with the deposit block: no payment links at all (Custom counts as the bill too); the deposit block and the access toggle stay", () => {
    renderWith({ balanceOn: true, bill: { result: { status: "ok" }, nowMs: NOW } });
    expect(screen.queryByRole("button", { name: /^Custom/ })).toBeNull();
    expect(screen.queryByLabelText("Custom amount in pounds")).toBeNull();
    expect(screen.queryByTestId("dfy-links")).toBeNull();
    expect(screen.getByTestId("deposit-block")).toBeInTheDocument();
    expect(screen.getByTestId("access-toggle")).toBeInTheDocument();
    expect(screen.getByTestId("deposit-block").compareDocumentPosition(screen.getByTestId("balance-panel")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("switch on, no deposit block: only the Deposit preset; no Custom", () => {
    renderWith({ balanceOn: true, bill: { result: { status: "ok" }, nowMs: NOW }, deposit: null } as never);
    expect(screen.getByRole("button", { name: /^Deposit/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Custom/ })).toBeNull();
    expect(screen.queryByLabelText("Custom amount in pounds")).toBeNull();
  });

  it("switch on but no read given → no Bill panel (and still no balance preset)", () => {
    renderWith({ balanceOn: true, bill: null });
    expect(screen.queryByTestId("balance-panel")).toBeNull();
    expect(balancePreset()).toBeNull();
  });
});
