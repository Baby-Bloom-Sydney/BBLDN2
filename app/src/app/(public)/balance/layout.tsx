import type { Metadata } from "next";
import type { ReactNode } from "react";

/**
 * `/balance/*` (plan 07 row `layout.tsx`, R10; 03's deposit layout). The page sits under the (public) layout, so the
 * URL stays `/balance/<code>`. The code is in that URL, so no page here sends a referrer (an outbound click would carry
 * it) and none is indexed or followed; `robots.ts` disallows the path too. Nothing else is added: no script here (the
 * page's client loads Stripe.js itself).
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */
export const metadata: Metadata = {
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function BalanceLayout({ children }: { readonly children: ReactNode }) {
  return <>{children}</>;
}
