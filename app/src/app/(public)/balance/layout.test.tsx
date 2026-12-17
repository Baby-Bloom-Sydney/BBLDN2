/**
 * `/balance/*`'s layout (plan 07 row `layout.tsx`, R10; 03's layout). The code is in the URL, so the page sends no
 * referrer and is never indexed or followed; it sits under the (public) layout, so the URL stays `/balance/<code>`.
 * The layout adds nothing else: no script (Stripe.js is loaded by the page's client only).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import BalanceLayout, { metadata } from "./layout";

describe("/balance layout", () => {
  it("no referrer, and never indexed or followed", () => {
    expect(metadata).toEqual({ referrer: "no-referrer", robots: { index: false, follow: false } });
  });

  it("renders its page and nothing else", () => {
    render(<BalanceLayout><p>the page</p></BalanceLayout>);
    expect(screen.getByText("the page")).toBeInTheDocument();
    expect(document.querySelectorAll("script")).toHaveLength(0);
  });

  it("loads no script (no next/script, no <script>)", () => {
    const source = readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "layout.tsx"), "utf8");
    expect(source).not.toMatch(/next\/script|<script|<Script/);
  });
});
