"use client";

/**
 * The Bill panel's parts (plan 07 row B7; brief §3, §7): the lines, the hours form, the goodwill form and the
 * check-in ticks. Each part only reads its slice of `balance-model.ts`'s model and calls back; `BalancePanel` runs
 * the actions. DfyPanel's look: its violet and white buttons (03's `DepositParts`), `Input` and `Label`.
 *
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { useId, useState, type FormEvent } from "react";
import { poundsToPence } from "@/app/admin/guarantees/rules";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isBillHours } from "@/lib/payments/balance/calc";
import { GUARANTEE_SHORT_NAME, type BalanceModel, type CheckinTick, type CheckinsModel } from "./balance-model";
import { BUTTON, QUIET_BUTTON } from "./DepositParts";

const NOTE_MAX = 500;
const FOCUS = " focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-1";
export const ACTION_BUTTON = BUTTON + FOCUS;
export const PLAIN_BUTTON = QUIET_BUTTON + FOCUS;
const FIELD = "h-8 text-sm";

export function BillLines({ model, pending, onRemove }: {
  readonly model: BalanceModel;
  readonly pending: boolean;
  readonly onRemove: (lineId: string) => void;
}) {
  return (
    <ul data-testid="bill-lines" className="divide-y divide-slate-100 rounded-md border border-slate-100">
      {model.lines.map((line) => (
        <li key={line.key} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
          <div className="min-w-0">
            <p className="break-words text-slate-900">{line.label}</p>
            {line.detail && <p className="break-words text-xs text-slate-500">{line.detail}</p>}
            {line.added && <p className="text-xs text-slate-500">{line.added}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="tabular-nums text-slate-900">{line.amount ?? "—"}</span>
            {line.lineId !== null && (
              <button type="button" disabled={pending} onClick={() => line.lineId && onRemove(line.lineId)} aria-label={`Remove ${line.label}`}
                className={`text-xs text-violet-700 hover:underline disabled:opacity-50${FOCUS}`}>
                Remove
              </button>
            )}
          </div>
        </li>
      ))}
      {model.total && (
        <li className="flex items-center justify-between gap-3 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-900">
          <span>{model.total.label}</span>
          <span className="tabular-nums">{model.total.amount}</span>
        </li>
      )}
    </ul>
  );
}

const submitWith = (run: () => void) => (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  run();
};

/** "Edit hours" (06's invoice is in: a reason is required) or "Save hours" (entered by hand). */
export function HoursForm({ editor, pending, onSave }: {
  readonly editor: NonNullable<BalanceModel["hours"]>;
  readonly pending: boolean;
  readonly onSave: (hours: number, reason: string | null) => void;
}) {
  const id = useId();
  const [hours, setHours] = useState(editor.current === null ? "" : String(editor.current));
  const [reason, setReason] = useState("");
  const value = hours.trim() === "" ? Number.NaN : Number(hours);
  const editing = editor.mode === "edit";
  const ready = isBillHours(value) && (!editing || reason.trim() !== "");
  const save = () => ready && onSave(value, editing ? reason.trim() : null);
  return (
    <form onSubmit={submitWith(save)} className="flex flex-wrap items-end gap-3">
      <div className="space-y-1">
        <Label htmlFor={`${id}-hours`} className="text-xs text-slate-600">Hours for the first week</Label>
        <Input id={`${id}-hours`} inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} className={`w-28 ${FIELD}`} />
      </div>
      {editing && (
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor={`${id}-reason`} className="text-xs text-slate-600">Reason for the change</Label>
          <Input id={`${id}-reason`} value={reason} maxLength={NOTE_MAX} onChange={(e) => setReason(e.target.value)} className={FIELD} />
        </div>
      )}
      <button type="submit" disabled={pending || !ready} className={ACTION_BUTTON}>{editing ? "Edit hours" : "Save hours"}</button>
    </form>
  );
}

export function GoodwillForm({ pending, onAdd }: { readonly pending: boolean; readonly onAdd: (pence: number, note: string) => Promise<boolean> }) {
  const id = useId();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const pence = poundsToPence(amount);
  const ready = pence !== null && pence > 0 && note.trim() !== "";
  /** The form clears only once the line is added; a refusal keeps what was typed. */
  const add = async () => {
    if (!ready || pence === null) return;
    if (!(await onAdd(pence, note.trim()))) return;
    setAmount("");
    setNote("");
  };
  return (
    <form onSubmit={submitWith(() => void add())} className="flex flex-wrap items-end gap-3">
      <div className="space-y-1">
        <Label htmlFor={`${id}-amount`} className="text-xs text-slate-600">{GUARANTEE_SHORT_NAME} amount (£)</Label>
        <Input id={`${id}-amount`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`w-28 ${FIELD}`} />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <Label htmlFor={`${id}-note`} className="text-xs text-slate-600">What it covers (the family sees this on their bill)</Label>
        <Input id={`${id}-note`} value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} className={FIELD} />
      </div>
      <button type="submit" disabled={pending || !ready} className={ACTION_BUTTON}>Add {GUARANTEE_SHORT_NAME} line</button>
    </form>
  );
}

const tickWords = (label: string, t: CheckinTick) => `✓ ${label} · ${t.at}${t.note ? ` — ${t.note}` : ""}`;

/** One check-in: done (its date and note), or a note box and its button. */
function NoteForm({ label, required, pending, onSubmit }: {
  readonly label: string;
  readonly required: boolean;
  readonly pending: boolean;
  readonly onSubmit: (note: string | null) => Promise<boolean>;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  const ready = !required || note.trim() !== "";
  /** The note clears only once the check-in is recorded; a refusal keeps it. */
  const send = async () => {
    if (!ready) return;
    if (await onSubmit(note.trim() === "" ? null : note.trim())) setNote("");
  };
  return (
    <form onSubmit={submitWith(() => void send())} className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1 space-y-1">
        <Label htmlFor={id} className="text-xs text-slate-600">{`Note: ${label.toLowerCase()}`}</Label>
        <Input id={id} value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} className={FIELD} />
      </div>
      <button type="submit" disabled={pending || !ready} className={PLAIN_BUTTON}>{label}</button>
    </form>
  );
}

const SIDES = [
  ["family", "Checked in with the family"],
  ["nanny", "Checked in with the nanny"],
] as const;

export function CheckinBlock({ checkins, pending, onRecord }: {
  readonly checkins: CheckinsModel;
  readonly pending: boolean;
  readonly onRecord: (side: "family" | "nanny" | "not_happy", note: string | null) => Promise<boolean>;
}) {
  return (
    <div className="space-y-2" data-testid="bill-checkins">
      <p className="text-sm font-medium text-slate-900">Check-ins</p>
      {SIDES.map(([side, label]) => {
        const done = checkins[side];
        return done ? (
          <p key={side} className="break-words text-sm text-green-700">{tickWords(label, done)}</p>
        ) : (
          <NoteForm key={side} label={label} required pending={pending} onSubmit={(note) => onRecord(side, note)} />
        );
      })}
      {checkins.notHappy.map((t, i) => (
        <p key={`${t.at}-${i}`} className="break-words text-sm text-amber-700">{`Not happy yet · ${t.at}${t.note ? ` — ${t.note}` : ""}`}</p>
      ))}
      <NoteForm label="Not happy yet — keep working" required={false} pending={pending} onSubmit={(note) => onRecord("not_happy", note)} />
    </div>
  );
}
