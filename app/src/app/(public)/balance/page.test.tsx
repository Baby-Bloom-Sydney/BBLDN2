/**
 * A plain `/balance` with no code (plan 07 row `page.tsx`): the one invalid page. Switch off → 404. Nothing is read.
 */
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ notFound: vi.fn(), clients: 0 }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    h.notFound();
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    h.clients += 1;
    throw new Error("no read on /balance");
  },
}));

import { PAY_COPY } from "@/lib/payments/balance/page-copy";
import BalanceIndexPage, { dynamic } from "./page";

beforeEach(() => {
  vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
  h.notFound.mockReset();
  h.clients = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("/balance", () => {
  it("is rendered per request", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it.each(["", "false", "TRUE", "1"])("switch %j → 404, with no read", (value) => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", value);
    expect(() => BalanceIndexPage()).toThrow("NEXT_NOT_FOUND");
    expect(h.notFound).toHaveBeenCalledTimes(1);
    expect(h.clients).toBe(0);
  });

  it("switch on → the one invalid page, with no read", () => {
    render(BalanceIndexPage());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(PAY_COPY.invalid);
    expect(h.clients).toBe(0);
  });
});
