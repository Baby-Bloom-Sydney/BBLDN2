"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { GoodwillLog as GoodwillLogRead } from "@/lib/guarantees/read-goodwill";
import type { FamilyPanel } from "@/lib/guarantees/read-panel";
import { recordGuarantee, type GuaranteeFamily } from "./actions";
import { FamilyMoneyPanel } from "./FamilyMoneyPanel";
import { GoodwillLog } from "./GoodwillLog";
import { NO_PAYOUT, OFFERED, penceToPoundsInput, type OfferedPromise } from "./one-month";
import { findOneMonthFamily } from "./one-month-actions";
import { FORM_COPY, errorText } from "./one-month-copy";
import { OneMonthLedger, type LedgerRefund } from "./OneMonthLedger";
import type { GuaranteeListRow } from "./types";

/**
 * `/admin/guarantees` with `ONE_MONTH_GUARANTEE_ENABLED` on — the client half (plan 08 row `OneMonthClient.tsx`;
 * brief 08 §0.1, §0.4, §0.6, §3 Admin; wording §5d). Today's grid: the record form on the left; the ledger and the
 * Placement Guarantee lines on the right. Find reads the family and its panel on the server; the form offers only
 * money back and "we keep looking"; money back pre-fills the fee actually paid (BAI may change it); "we keep
 * looking" sends no payout. Records through today's `recordGuarantee`, then refreshes the list and finds the family
 * again so the panel shows the new state. BB-wave2-231126/b08, 2026-12-18.
 */

interface Props {
  rows: readonly GuaranteeListRow[];
  refunds: Readonly<Record<string, LedgerRefund>>;
  goodwill: GoodwillLogRead;
  goodwillLimit: number;
}

export function OneMonthClient({ rows, refunds, goodwill, goodwillLimit }: Props) {
  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,380px)_1fr]">
      <RecordForm />
      <div className="min-w-0 space-y-6">
        <OneMonthLedger rows={rows} refunds={refunds} />
        <GoodwillLog log={goodwill} limit={goodwillLimit} />
      </div>
    </div>
  );
}

interface Found {
  readonly email: string;
  readonly family: GuaranteeFamily;
  readonly panel: FamilyPanel;
}

interface Fields {
  readonly choice: OfferedPromise | "";
  readonly conditionMet: boolean;
  readonly outcome: string;
  readonly refund: string;
  readonly notes: string;
}

interface Line {
  readonly tone: "error" | "ok";
  readonly text: string;
}

const EMPTY_FIELDS: Fields = Object.freeze({ choice: "", conditionMet: true, outcome: "", refund: "", notes: "" });
const RECORDED: Line = Object.freeze({ tone: "ok", text: FORM_COPY.recorded });
const NO_PAYOUT_INPUT = String(NO_PAYOUT);
const errorLine = (code: string): Line => ({ tone: "error", text: errorText(code) });

/** The fee actually paid, as the form's pounds; nothing when the payments could not be read. */
const prefill = (found: Found | null): string =>
  found?.panel.money.ok ? penceToPoundsInput(found.panel.money.value.feeActuallyPaidPence) : "";

function useOneMonthForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [fields, setFields] = useState<Fields>(EMPTY_FIELDS);
  const [lines, setLines] = useState<readonly Line[]>([]);

  const lookup = () =>
    startTransition(async () => {
      setLines([]);
      const r = await findOneMonthFamily(email);
      setFound(r.ok ? { email, family: r.family, panel: r.panel } : null);
      setFields(EMPTY_FIELDS);
      if (!r.ok) setLines([errorLine(r.error)]);
    });

  const choose = (choice: OfferedPromise) => setFields((f) => ({ ...f, choice, refund: choice === "G2" ? prefill(found) : f.refund }));

  const save = () =>
    startTransition(async () => {
      if (!found) return;
      setLines([]);
      const r = await recordGuarantee({
        parentUserId: found.family.parentUserId,
        promise: fields.choice,
        conditionMet: fields.conditionMet,
        outcome: fields.outcome,
        paidOutPounds: fields.choice === "G5" ? NO_PAYOUT_INPUT : fields.refund,
        notes: fields.notes,
      });
      if (!r.ok) return setLines([errorLine(r.error)]);
      setFields(EMPTY_FIELDS);
      router.refresh();
      const again = await findOneMonthFamily(found.email);
      setFound(again.ok ? { email: found.email, family: again.family, panel: again.panel } : null);
      setLines(again.ok ? [RECORDED] : [RECORDED, errorLine(again.error)]);
    });

  return { pending, email, setEmail, found, fields, setFields, lines, lookup, choose, save };
}

type Form = ReturnType<typeof useOneMonthForm>;

function RecordForm() {
  const form = useOneMonthForm();
  const locked = !form.found || form.pending;
  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <h2 className="text-base font-semibold text-slate-900">{FORM_COPY.heading}</h2>
        <FindRow form={form} />
        {form.found && <FamilyMoneyPanel family={form.found.family} panel={form.found.panel} />}
        <ChoiceFieldset form={form} locked={locked} />
        <DetailFields form={form} locked={locked} />
        <Button type="button" onClick={form.save} disabled={locked} className="w-full">
          {FORM_COPY.record}
        </Button>
        <div role="status" className="space-y-1 text-sm">
          {form.lines.map((line) => (
            <p key={line.text} className={line.tone === "error" ? "text-red-700" : "text-emerald-700"}>
              {line.text}
            </p>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function FindRow({ form }: { form: Form }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="om-email">{FORM_COPY.email}</Label>
      <div className="flex gap-2">
        <Input id="om-email" type="email" value={form.email} onChange={(e) => form.setEmail(e.target.value)} />
        <Button type="button" variant="outline" onClick={form.lookup} disabled={form.pending || !form.email.trim()}>
          {FORM_COPY.find}
        </Button>
      </div>
    </div>
  );
}

function ChoiceFieldset({ form, locked }: { form: Form; locked: boolean }) {
  const moneyOk = form.found?.panel.money.ok === true;
  return (
    <fieldset className="space-y-1.5" disabled={locked}>
      <legend className="text-sm font-medium text-slate-700">{FORM_COPY.choice}</legend>
      {OFFERED.map((p) => {
        const off = locked || (p === "G2" && !moneyOk);
        return (
          <label key={p} className={`flex items-start gap-2 text-sm ${off ? "text-slate-400" : "text-slate-700"}`}>
            <input
              type="radio"
              name="om-choice"
              value={p}
              className="mt-1 accent-violet-700"
              checked={form.fields.choice === p}
              disabled={off}
              onChange={() => form.choose(p)}
            />
            <span>{FORM_COPY.choices[p]}</span>
          </label>
        );
      })}
    </fieldset>
  );
}

function DetailFields({ form, locked }: { form: Form; locked: boolean }) {
  const { fields, setFields } = form;
  const set = (patch: Partial<Fields>) => setFields((f) => ({ ...f, ...patch }));
  return (
    <fieldset className="space-y-3" disabled={locked}>
      <div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" aria-describedby="om-condition-hint" checked={fields.conditionMet} onChange={(e) => set({ conditionMet: e.target.checked })} />
          {FORM_COPY.condition}
        </label>
        <p id="om-condition-hint" className="text-xs text-slate-500">{FORM_COPY.conditionHint}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="om-outcome">{FORM_COPY.outcome}</Label>
        <Input id="om-outcome" value={fields.outcome} onChange={(e) => set({ outcome: e.target.value })} />
      </div>
      {fields.choice === "G2" && (
        <div className="space-y-1.5">
          <Label htmlFor="om-refund">{FORM_COPY.refund}</Label>
          <Input id="om-refund" inputMode="decimal" aria-describedby="om-refund-hint" value={fields.refund} onChange={(e) => set({ refund: e.target.value })} />
          <p id="om-refund-hint" className="text-xs text-slate-500">{FORM_COPY.refundHint}</p>
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="om-notes">{FORM_COPY.notes}</Label>
        <Textarea id="om-notes" rows={3} value={fields.notes} onChange={(e) => set({ notes: e.target.value })} />
      </div>
    </fieldset>
  );
}
