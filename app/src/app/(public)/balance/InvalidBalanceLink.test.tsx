/**
 * The payment page's plain notices (plan 07 §5d wording D; plan §5 rows `done/page.tsx`, `publishable-key.ts`), in
 * 03's deposit shell (the violet card, one column, mobile first). Each is one heading line; none offers a login, a
 * dashboard or any other link.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PAY_COPY } from "@/lib/payments/balance/page-copy";
import { BalanceAlreadyPaid, BalanceConfirming, BalanceDone, BalanceUnavailable, InvalidBalanceLink } from "./InvalidBalanceLink";

describe("balance notices", () => {
  it.each([
    ["InvalidBalanceLink", InvalidBalanceLink, PAY_COPY.invalid],
    ["BalanceAlreadyPaid", BalanceAlreadyPaid, PAY_COPY.alreadyPaid],
    ["BalanceDone", BalanceDone, PAY_COPY.done],
    ["BalanceConfirming", BalanceConfirming, PAY_COPY.confirming],
    ["BalanceUnavailable", BalanceUnavailable, PAY_COPY.unavailable],
  ])("%s: one heading in the page's main, no link or button", (_name, Notice, heading) => {
    render(<Notice />);
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(heading);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("marks the paid and done notices with the success tick, the others with the plain mark", () => {
    const { container, unmount } = render(<BalanceDone />);
    expect(container.querySelector("svg.text-green-600")).not.toBeNull();
    unmount();
    const paid = render(<BalanceAlreadyPaid />);
    expect(paid.container.querySelector("svg.text-green-600")).not.toBeNull();
    paid.unmount();
    const invalid = render(<InvalidBalanceLink />);
    expect(invalid.container.querySelector("svg.text-green-600")).toBeNull();
  });
});
