/**
 * The family's payment page: its plain notices (plan 07 §5d wording D; plan §5 rows `done/page.tsx` and
 * `publishable-key.ts`). Each is one heading in 03's deposit shell (`DepositNotice`: the violet card, one 36rem column,
 * mobile first), so `/balance` looks like `/deposit`.
 *
 * - `InvalidBalanceLink`: ONE message for every bad case (malformed, unknown or replaced code, a closed bill, a
 *   cancelled intent), so it reveals nothing. No login or dashboard link.
 * - `BalanceAlreadyPaid`, `BalanceDone`: the success tick. `BalanceConfirming`: a payment Stripe is still processing.
 * - `BalanceUnavailable`: the key is missing, or a read or Stripe failed.
 *
 * No hooks and no `"use client"`: the server pages render these.
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { PAY_COPY } from "@/lib/payments/balance/page-copy";
import { DepositNotice } from "../deposit/InvalidDepositLink";

export function InvalidBalanceLink() {
  return <DepositNotice heading={PAY_COPY.invalid} />;
}

export function BalanceAlreadyPaid() {
  return <DepositNotice heading={PAY_COPY.alreadyPaid} tone="success" />;
}

export function BalanceDone() {
  return <DepositNotice heading={PAY_COPY.done} tone="success" />;
}

export function BalanceConfirming() {
  return <DepositNotice heading={PAY_COPY.confirming} />;
}

export function BalanceUnavailable() {
  return <DepositNotice heading={PAY_COPY.unavailable} />;
}
