"use client";

/**
 * The Bill panel in the family's Done-for-you panel (plan 07 row B7; brief §0, §3, §7; 07a handoffs 3–5, 8).
 * Rendered by `DfyPanel` only while `DFY_SAVED_CARD_BALANCE_ENABLED` is on; the dossier page reads `readBillView`
 * (the Stripe check first) and passes it here with the server's time.
 *
 * - A failed read: "Couldn't load the bill — try again" as an alert, with a retry; never an empty or guessed panel.
 * - No family row, or not a done-for-you family: nothing.
 * - Otherwise `buildBalanceModel`'s state, its forms and its one action button. Every control is locked while an
 *   action runs (one Charge per press; the server's claim refuses a second). Every answer that needs words is an
 *   amber `role="alert"` line, and the page refreshes after each action, so the panel shows the stored state.
 * - It never gets a PaymentIntent id, a link code or a full card number (the view carries none).
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { addBalanceGoodwill } from "@/lib/payments/balance/actions/add-goodwill";
import { approveBalance } from "@/lib/payments/balance/actions/approve";
import { chargeBalance } from "@/lib/payments/balance/actions/charge";
import { closeBalanceAtZero } from "@/lib/payments/balance/actions/close-zero";
import { emailBalanceLink } from "@/lib/payments/balance/actions/email-link";
import { recordBalanceCheckin } from "@/lib/payments/balance/actions/record-checkin";
import { removeBalanceLine } from "@/lib/payments/balance/actions/remove-line";
import { setBalanceHours } from "@/lib/payments/balance/actions/set-hours";
import type { ChargeState } from "@/lib/payments/balance/read";
import type { BillView, BillViewResult } from "@/lib/payments/balance/view";
import { balanceMessage, buildBalanceModel, resultNotice, type ActionKind, type BalanceActionAnswer, type BalanceModel } from "./balance-model";
import { ACTION_BUTTON, BillLines, CheckinBlock, GoodwillForm, HoursForm, PLAIN_BUTTON } from "./BalanceParts";
import { AlertLine, useOneAtATime } from "./DepositParts";

export interface BalancePanelProps {
  readonly parentUserId: string;
  readonly result: BillViewResult;
  /** The server's time when it read the bill (no second clock on the client). */
  readonly nowMs: number;
}

const ACTIONS: Readonly<Record<ActionKind, (parentUserId: string) => Promise<BalanceActionAnswer>>> = {
  charge: chargeBalance,
  email_link: emailBalanceLink,
  resend_link: emailBalanceLink,
  close_zero: closeBalanceAtZero,
};

const STATUS_TONE: Readonly<Partial<Record<ChargeState, string>>> = {
  paid: "text-green-700",
  closed: "text-green-700",
  failed: "text-amber-700",
};

function Heading({ id, model }: { readonly id: string; readonly model: BalanceModel | null }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id={id} className="text-sm font-medium text-slate-900">Bill</h3>
      {model?.dueBadge && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">Check-in due</span>}
      {model?.checkinFrom && <span className="text-xs text-slate-500">{model.checkinFrom}</span>}
    </div>
  );
}

function LoadError() {
  const router = useRouter();
  const id = useId();
  return (
    <section aria-labelledby={id} data-testid="balance-panel" className="space-y-2 border-t border-slate-100 pt-4">
      <Heading id={id} model={null} />
      <AlertLine text="Couldn't load the bill — try again." />
      <button type="button" onClick={() => router.refresh()} className={PLAIN_BUTTON}>Try again</button>
    </section>
  );
}

function Outcome({ model, tone }: { readonly model: BalanceModel; readonly tone: string }) {
  return (
    <>
      {model.notes.map((note) => <p key={note} className="break-words text-sm text-slate-600">{note}</p>)}
      {model.confirmed && <p className="text-sm text-slate-900">{model.confirmed}</p>}
      {model.status && <p data-testid="balance-status" className={`text-sm font-medium ${tone}`}>{model.status}</p>}
      {model.linkNote && <p className="text-xs text-slate-500">{model.linkNote}</p>}
      {model.owedBack && (
        <p className="text-sm text-slate-900">
          {model.owedBack.text} ·{" "}
          <Link href={model.owedBack.href} className="text-violet-700 hover:underline">Open the refund steps</Link>
        </p>
      )}
    </>
  );
}

function ApproveRow({ approve, pending, onApprove }: {
  readonly approve: NonNullable<BalanceModel["approve"]>;
  readonly pending: boolean;
  readonly onApprove: () => void;
}) {
  return (
    <div className="space-y-1">
      <button type="button" disabled={pending || !approve.enabled} onClick={onApprove} className={ACTION_BUTTON}>Approve and send bill</button>
      {approve.blockers.length > 0 && <p className="text-xs text-slate-500">{`Needs: ${approve.blockers.join(", ")}.`}</p>}
    </div>
  );
}

function BillBody({ parentUserId, view, nowMs }: { readonly parentUserId: string; readonly view: BillView; readonly nowMs: number }) {
  const router = useRouter();
  const id = useId();
  const { pending, run: once } = useOneAtATime();
  const [message, setMessage] = useState<string | null>(null);
  const model = buildBalanceModel(view, nowMs);
  const state = view.panel.bill?.chargeState ?? null;
  const action = model.action;

  /** One action at a time (03's guard: a second press before the first returns does nothing), then a refresh. */
  const run = (act: () => Promise<BalanceActionAnswer>) =>
    void once(
      async () => {
        setMessage(null);
        setMessage(resultNotice(await act()));
        router.refresh();
      },
      () => {
        setMessage(balanceMessage("error"));
        router.refresh();
      },
    );

  return (
    <section aria-labelledby={id} data-testid="balance-panel" className="space-y-3 border-t border-slate-100 pt-4">
      <Heading id={id} model={model} />
      <BillLines model={model} pending={pending} onRemove={(lineId) => run(() => removeBalanceLine(parentUserId, { lineId }))} />
      <Outcome model={model} tone={(state && STATUS_TONE[state]) ?? "text-slate-900"} />
      {model.hours && (
        <HoursForm editor={model.hours} pending={pending}
          onSave={(hours, reason) => run(() => setBalanceHours(parentUserId, reason === null ? { source: "hand", hours, reason: null } : { source: "edited", hours, reason }))} />
      )}
      {model.canAddGoodwill && (
        <GoodwillForm pending={pending} onAdd={(pence, note) => run(() => addBalanceGoodwill(parentUserId, { kind: "goodwill", pence, note }))} />
      )}
      {model.checkins && (
        <CheckinBlock checkins={model.checkins} pending={pending}
          onRecord={(side, note) => run(() => recordBalanceCheckin(parentUserId, side === "not_happy" ? { side, note } : { side, note: note ?? "" }))} />
      )}
      {model.approve && <ApproveRow approve={model.approve} pending={pending} onApprove={() => run(() => approveBalance(parentUserId))} />}
      {action && (
        <button type="button" disabled={pending} onClick={() => run(() => ACTIONS[action.kind](parentUserId))} className={ACTION_BUTTON}>
          {action.label}
        </button>
      )}
      <div aria-live="polite">{message && <AlertLine text={message} />}</div>
    </section>
  );
}

/** The Bill panel; see the file header. */
export function BalancePanel({ parentUserId, result, nowMs }: BalancePanelProps) {
  if (result.status === "error") return <LoadError />;
  if (result.status === "none" || !result.view.panel.isDfy) return null;
  return <BillBody parentUserId={parentUserId} view={result.view} nowMs={nowMs} />;
}
