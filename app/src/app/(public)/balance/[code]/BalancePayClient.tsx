"use client";

/**
 * The family's payment page, drawn (plan 07 row `BalancePayClient.tsx`, §2c, §5d wording D; brief §4a (a); ledger B07
 * 07c C6). One PaymentIntent per bill, made by 07b; this page only confirms it, on-session.
 *
 * - "Pay your balance", the amount, "Your final bill after Sophie's first week."
 * - The saved card's button ("Pay <amount> with Visa ending 4242") → `payWithSavedCard(code)`: the server confirms the
 *   intent with the saved card. `requires_action` → `stripe.handleNextAction` with the secret this page already holds
 *   (her bank's check, e.g. 3-D Secure).
 * - "Or use another card or Apple Pay", the Payment Element on the same secret, and Pay → `stripe.confirmPayment`
 *   with `redirect: "if_required"` (a redirecting method comes back to the done page).
 * - While paying: "Processing your payment…" in a live region, and every button locked (a ref too, so a double tap is
 *   one request). Succeeded or processing → the done page, which reads Stripe again and records the result. Anything
 *   else → "Your payment didn't go through…" (focused), and the buttons back. A code the server no longer accepts →
 *   the server page is read again (paid → "already paid"; dead → invalid); so is a page restored from the cache.
 * - Pay waits for the card fields to be drawn (`onReady`). Stripe.js that fails to load → "Payment is not available
 *   right now." with the buttons locked. A long label wraps inside its button on a phone.
 *
 * Props are what the server proved and worded: the code, the publishable key, the client secret, and the lines. No
 * bill, customer, card or intent id reaches this file; the secret goes only to Stripe.js and is never drawn.
 *
 * Test ids for the proofs: `balance-pay`, `balance-amount`, `balance-pay-saved`, `balance-pay-new`.
 * BB-wave2-231126/07-build, 2026-12-16.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe, type Appearance, type Stripe, type StripeElements } from "@stripe/stripe-js";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PAY_COPY } from "@/lib/payments/balance/page-copy";
import { DepositShell } from "../../deposit/InvalidDepositLink";
import { payWithSavedCard, type PayWithSavedCardResult } from "./actions";

export interface BalancePayClientProps {
  readonly code: string;
  readonly publishableKey: string;
  readonly clientSecret: string;
  /** The amount in pounds, from `amountLine`. */
  readonly amount: string;
  /** "Pay <amount>", from `payButton`. */
  readonly payLabel: string;
  /** "Pay <amount> with Visa ending 4242", or null when there is no saved card on the intent's customer. */
  readonly savedCardLabel: string | null;
  /** "Your final bill after Sophie's first week.", or null when the nanny's first name can't be read. */
  readonly finalBill: string | null;
}

type Phase = "idle" | "processing" | "failed";
/** How a press ended: on to the done page; the failed line; the failed line and the server page again; or nothing. */
type Outcome = "done" | "failed" | "stale" | "unfinished";

/** The violet of the app's buttons (Tailwind violet-600) and its card radius, for Stripe's own fields. */
const APPEARANCE: Appearance = Object.freeze({ theme: "stripe", variables: { colorPrimary: "#7c3aed", borderRadius: "8px" } });
const HEADING = "text-xl font-semibold leading-snug text-slate-900 focus:outline-none sm:text-2xl";
/** Full width, and a label that wraps inside the button at a phone's width ("Pay £1,234.56 with Mastercard ending 4444"). */
const WIDE = "h-auto min-h-11 w-full whitespace-normal px-4 py-2 text-center text-base";
const PRIMARY = `${WIDE} bg-violet-600 hover:bg-violet-700`;
const SECONDARY = `${WIDE} border-violet-300 text-violet-700 hover:bg-violet-50`;
const NOTICE = "rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 focus:outline-none";
const TRY_AGAIN: PayWithSavedCardResult = Object.freeze({ ok: false, error: "try_again" });

const doneUrl = (code: string): string => `/balance/${code}/done`;

/** Stripe.js's answer (`handleNextAction` or `confirmPayment`), read only as far as this page needs. */
interface StripeAnswer {
  readonly error?: { readonly type?: string };
  readonly paymentIntent?: { readonly status: string };
}
const isThrough = (answer: StripeAnswer): boolean =>
  answer.paymentIntent?.status === "succeeded" || answer.paymentIntent?.status === "processing";

/** Her bank's check on the saved card. Stripe.js throws on an intent in any other state: that is a failure too. */
async function bankCheck(stripe: Stripe, clientSecret: string): Promise<Outcome> {
  try {
    return isThrough(await stripe.handleNextAction({ clientSecret })) ? "done" : "failed";
  } catch {
    return "failed";
  }
}

/** The saved card's button. A throw (the network) is a failure, never an unhandled rejection or a stuck button. */
async function savedCardOutcome(stripe: Stripe, code: string, clientSecret: string): Promise<Outcome> {
  let result: PayWithSavedCardResult;
  try {
    result = await payWithSavedCard(code);
  } catch {
    result = TRY_AGAIN;
  }
  if (result.ok) return result.kind === "done" ? "done" : bankCheck(stripe, clientSecret);
  return result.error === "invalid" || result.error === "balance_disabled" ? "stale" : "failed";
}

/** Another card or Apple Pay. A form she hasn't finished is Stripe's to point out, not a failed payment. */
async function newCardOutcome(stripe: Stripe, elements: StripeElements, code: string): Promise<Outcome> {
  try {
    const answer: StripeAnswer = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
      confirmParams: { return_url: `${window.location.origin}${doneUrl(code)}` },
    });
    if (answer.error?.type === "validation_error") return "unfinished";
    return isThrough(answer) ? "done" : "failed";
  } catch {
    return "failed";
  }
}

/** The page's one payment at a time: its phase, and the two presses. */
function usePayment(code: string, clientSecret: string) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const inFlight = useRef(false);
  // Back through the browser's cache (after a redirecting method): the page comes back as it was left, locked. The
  // buttons come back, and the server page is read again (it may be paid by now).
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      inFlight.current = false;
      setPhase("idle");
      router.refresh();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [router]);
  const run = async (attempt: () => Promise<Outcome>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPhase("processing");
    const outcome = await attempt();
    if (outcome === "done") return router.push(doneUrl(code)); // stays locked while it leaves
    inFlight.current = false;
    setPhase(outcome === "unfinished" ? "idle" : "failed");
    if (outcome === "stale") router.refresh();
  };
  const paySaved = () => {
    if (stripe !== null) void run(() => savedCardOutcome(stripe, code, clientSecret));
  };
  const payNew = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (stripe !== null && elements !== null) void run(() => newCardOutcome(stripe, elements, code));
  };
  return { phase, ready: stripe !== null && elements !== null, paySaved, payNew };
}

function Spinning({ on, children }: { readonly on: boolean; readonly children: ReactNode }) {
  return (
    <>
      {on && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
      {children}
    </>
  );
}

/** A line she must not miss: announced, and focused when it appears so a keyboard or screen reader is taken to it. */
function Notice({ text }: { readonly text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return <p ref={ref} role="alert" tabIndex={-1} className={NOTICE}>{text}</p>;
}

function PayBody(props: BalancePayClientProps & { readonly unavailable: boolean }) {
  const { phase, ready, paySaved, payNew } = usePayment(props.code, props.clientSecret);
  const [fieldsDrawn, setFieldsDrawn] = useState(false);
  const busy = phase === "processing";
  const saved = props.savedCardLabel;
  return (
    <>
      <h1 tabIndex={-1} className={HEADING}>{PAY_COPY.heading}</h1>
      <div className="flex flex-col gap-1">
        <p data-testid="balance-amount" className="text-3xl font-semibold tabular-nums tracking-tight text-slate-900">{props.amount}</p>
        {props.finalBill !== null && <p className="text-sm text-slate-600">{props.finalBill}</p>}
      </div>
      <p role="status" className="min-h-5 text-sm text-slate-600">{busy ? PAY_COPY.processing : ""}</p>
      {props.unavailable && <Notice text={PAY_COPY.unavailable} />}
      {phase === "failed" && <Notice text={PAY_COPY.failed} />}
      {saved !== null && (
        <>
          <Button type="button" size="lg" data-testid="balance-pay-saved" className={PRIMARY} disabled={!ready || busy} aria-busy={busy} onClick={paySaved}>
            <Spinning on={busy}>{saved}</Spinning>
          </Button>
          <p className="text-center text-sm text-slate-500">{PAY_COPY.orAnother}</p>
        </>
      )}
      <form onSubmit={payNew} className="flex flex-col gap-4">
        <PaymentElement onReady={() => setFieldsDrawn(true)} />
        <Button
          type="submit"
          size="lg"
          variant={saved !== null ? "outline" : "default"}
          data-testid="balance-pay-new"
          className={saved !== null ? SECONDARY : PRIMARY}
          disabled={!ready || !fieldsDrawn || busy}
          aria-busy={busy}
        >
          <Spinning on={busy}>{props.payLabel}</Spinning>
        </Button>
      </form>
    </>
  );
}

/** Stripe.js, loaded once. One that fails to load (a blocker, offline) is `null`, never an unhandled rejection. */
function useStripeJs(publishableKey: string): { readonly promise: Promise<Stripe | null>; readonly unavailable: boolean } {
  const [promise] = useState(() => loadStripe(publishableKey).catch(() => null));
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let live = true;
    void promise.then((stripe) => {
      if (live && stripe === null) setUnavailable(true);
    });
    return () => {
      live = false;
    };
  }, [promise]);
  return { promise, unavailable };
}

export function BalancePayClient(props: BalancePayClientProps) {
  const { promise, unavailable } = useStripeJs(props.publishableKey);
  const options = useMemo(() => ({ clientSecret: props.clientSecret, appearance: APPEARANCE }), [props.clientSecret]);
  return (
    <DepositShell>
      <Elements stripe={promise} options={options}>
        <div data-testid="balance-pay" className="flex flex-col gap-5">
          <PayBody {...props} unavailable={unavailable} />
        </div>
      </Elements>
    </DepositShell>
  );
}
