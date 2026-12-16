import { notFound } from "next/navigation";
import { balanceEnabled } from "@/lib/features/flags";
import { InvalidBalanceLink } from "./InvalidBalanceLink";

/**
 * A plain `/balance` with no code (plan 07 row `page.tsx`): the one invalid page, as any bad code. Switch off → 404.
 * Nothing is read.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */
export const dynamic = "force-dynamic";

export default function BalanceIndexPage() {
  if (!balanceEnabled()) notFound();
  return <InvalidBalanceLink />;
}
