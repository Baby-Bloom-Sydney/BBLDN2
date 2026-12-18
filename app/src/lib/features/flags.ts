/**
 * Build-time hide switches for product features London does not sell yet (Stage 5, P-23: hide, never delete).
 *
 * One switch per feature. Each is **off** unless its env var is the literal string "true" (trimmed). Absent
 * means hidden, and none of them is set in any environment. While off, the feature's routes answer 404
 * before any read, its nav entries are filtered out and whatever it gated counts as open. The code stays,
 * and setting the flag reopens it.
 *
 * Read at call time (tests flip them). Client components reach the same expression because `next.config.mjs`
 * inlines each variable at build (the 4a-i `PAYOUTS_ENABLED` pattern), so flipping one needs a rebuild. The
 * state is not secret: the hidden code ships either way.
 *
 * Sibling of `@/lib/payments/flags` (which keeps `payoutsEnabled()`).
 */

/** Fail-closed parse: only the literal "true" (trimmed) turns a hide switch on. */
function isOn(value: string | undefined): boolean {
  return value?.trim() === "true";
}

/**
 * The share-to-unlock viral loop (Stage 5 ruling 2, N-3; unit 5b).
 *
 * While off:
 * - `/nanny/share`, `/parent/matches/share`, `/parent/babysitting/[id]/share`, `/test/shareprofile` → `notFound()`.
 * - `/api/check-share-screenshot` → 404.
 * - The `viral-loop` server-action writers refuse with `"share_loop_disabled"`.
 * - The nav "Share Profile" entry and the funnel's share CTA are not rendered.
 * - `isShareUnlocked()` is true for everyone.
 */
export function shareLoopEnabled(): boolean {
  return isOn(process.env.SHARE_LOOP_ENABLED);
}

/**
 * Whether what the share loop gated is open for a nanny. When the loop is off, it is open for every nanny
 * from day 1. When it is on, the old rule applies: `nannies.visible_in_bsr === true`, which the DB trigger
 * chain sets on share approval.
 */
export function isShareUnlocked(visibleInBsr: boolean | null | undefined): boolean {
  return !shareLoopEnabled() || visibleInBsr === true;
}

/**
 * The babysitting line (Stage 5 ruling 1, N-1; unit 5c). It will reopen later; code and tables stay.
 *
 * While off:
 * - The parent and nanny hub "Babysitting" tabs stay and say "Coming soon." (`BabysittingComingSoon`); so do
 *   `/parent/babysitting` and `/nanny/babysitting` (not 404, so nav links keep working).
 * - `/babysitting/[id]`, `/api/og/babysitting/[id]`, `/api/chat/bsr/[id]`, `/api/babysitting` → 404; the payment
 *   page redirects to `/parent/babysitting`; the sitemap skips babysitting.
 * - The `babysitting` server-action writers refuse with `"babysitting_disabled"` and its readers return empty, so
 *   the lazy expiry / reminder sweeps never run. `getLondonDistricts()` is not babysitting and stays live.
 * - Katie's `bsr` module and `bsr_job` tile are not offered.
 */
export function babysittingEnabled(): boolean {
  return isOn(process.env.BABYSITTING_ENABLED);
}

/**
 * The old DFY Standard tier checkout (Stage 5 ruling 7; unit 5g).
 *
 * While off:
 * - `/parent/matches/checkout` and `/parent/matches/matchmaker` (which only redirects into it) → `notFound()`.
 * - Every link to `/parent/matches/checkout` is not rendered.
 *
 * `confirmMatchmaking` and `/parent/matchmaking` are kept on purpose (ledger 5g §1, P-25). That page is the only
 * self-serve activation for a position autofire never activated.
 */
export function legacyTierCheckoutEnabled(): boolean {
  return isOn(process.env.LEGACY_TIER_CHECKOUT_ENABLED);
}

/**
 * Booking the parent's Complimentary matchmaker call, and BAI's call list (brief 04; plan `BUILD/plans/04-plan.md`).
 *
 * While off:
 * - Every `src/lib/calls` operation refuses with `"call_booking_disabled"` before any read, and every cross-brief
 *   contract (`calls/contracts.ts`) returns `null`.
 * - Later PRs gate the rest on the same switch: sign-up redirects and subtitles keep today's text, `/matchmaking/call`
 *   and `/admin/calls` → `notFound()`, the call-reminders cron → 404, no nav entry, no hub card, no email.
 */
export function callBookingEnabled(): boolean {
  return isOn(process.env.CALL_BOOKING_ENABLED);
}

/**
 * Cohorts in admin (brief 02; plan `BUILD/plans/02-plan.md`). A **launch** switch, set to "true" at switch-on (#14).
 *
 * While off:
 * - `/admin/cohorts` → `notFound()` before any auth check or read; no Cohorts entry in either admin nav.
 * - The `/admin/cohorts` actions refuse with `"cohorts_disabled"` before any read.
 * - The family dossier makes no cohort read and shows no "Current cohort" line; 04's call page shows none either.
 * - Never gated: re-opening a place on a full Stripe refund (and 03's take-a-place) — a payment already made is
 *   always recorded. With no place for the payment they do nothing. Recorded places stay while it's off.
 */
export function cohortsEnabled(): boolean {
  return isOn(process.env.COHORTS_ENABLED);
}

/**
 * The nanny invoice generator (brief 06; plan `BUILD/plans/06-plan.md`). A **launch** switch, set to "true" at
 * switch-on (#14).
 *
 * While off:
 * - Every `src/lib/invoices` operation refuses with `"invoices_disabled"` (or returns `null` / `[]`) before any read,
 *   so no database, storage or email call happens; brief 07's readers return nothing and 07 asks BAI for the hours.
 * - Later PRs gate the rest on the same switch: `/nanny/invoices`, its PDF route and `/admin/invoices` →
 *   `notFound()` before any auth or read; no avatar item, popup button or admin entry; Katie's hidden-tab paths
 *   unchanged. Recorded invoices and PDFs stay while it's off.
 */
export function nannyInvoicesEnabled(): boolean {
  return isOn(process.env.NANNY_INVOICES_ENABLED);
}

/**
 * The deposit link (brief 03; plan `BUILD/plans/03-plan.md`). A **launch** switch, set to "true" at switch-on (#14).
 * It is on only while `COHORTS_ENABLED` is on too: a deposit takes a cohort place.
 *
 * While off:
 * - `/deposit`, `/deposit/<code>` and its done page → `notFound()` before any read; every deposit action refuses
 *   with `"deposit_disabled"` before any read.
 * - The family dossier makes no deposit read and keeps today's Deposit preset; `createDfyPaymentLink` behaves as
 *   today. 02's pre-booked count reads "not connected yet" and 04's pre-book requests are empty.
 *
 * Never gated: the webhook step for a session that carries a deposit link (and its card save) — a payment already
 * made is always recorded. Recorded deposits, saved cards, places and pre-bookings stay while it's off.
 */
export function depositLinkEnabled(): boolean {
  return isOn(process.env.DEPOSIT_LINK_ENABLED) && cohortsEnabled();
}

/**
 * JustCall call logging (brief 05 §8; plan `BUILD/plans/05-plan.md`, PR 05a-1). On only while `CALL_BOOKING_ENABLED`
 * is on too: every logged call is an attempt in 04's call log. **Server only** — not inlined in `next.config.mjs`; the
 * webhook route and 04's server readers are the only callers.
 *
 * While off:
 * - `/api/webhooks/justcall` → 404 before it reads anything, so no JustCall API request leaves the app.
 * - Later PRs (05a-2): no Unmatched list, no JustCall words in History; `/admin/calls` is today's.
 *
 * Never gated: nothing. A call made while it's off is never received; JustCall keeps its own log.
 */
export function justcallWebhookEnabled(): boolean {
  return isOn(process.env.JUSTCALL_WEBHOOK_ENABLED) && callBookingEnabled();
}

/**
 * The JustCall dialer (brief 05 §8; plan `BUILD/plans/05-plan.md`, PR 05b): the dialer panel, Call buttons that fill it,
 * Call next and the after-call form on `/admin/calls`. On only while `CALL_BOOKING_ENABLED` is on too. Inlined in
 * `next.config.mjs`, so the client reads the same switch, and the dialer's code is only built into a build with it on
 * (`use-justcall-dialer.ts` loads the SDK behind the inlined value). Separate from the logging switch above; the
 * ratified order turns logging on first (plan §7: A both off, B logging, C dialer).
 *
 * While off: no panel, no Call next, no SDK chunk; 04's `tel:` links and manual outcome form, exactly as before.
 *
 * Never gated: nothing.
 */
export function justcallEnabled(): boolean {
  return isOn(process.env.JUSTCALL_ENABLED) && callBookingEnabled();
}

/**
 * The balance bill (brief 07 §8; plan `BUILD/plans/07-plan.md`). **Server only** — not inlined in `next.config.mjs`;
 * server code reads it and passes it down as a prop. Independent of the deposit and invoice switches: with the
 * deposit off every family takes the link path, and with invoices off BAI enters the hours.
 *
 * While off:
 * - A placement adds no first-week line and sends no estimate email.
 * - Later PRs (07b, 07c): the bill actions refuse with `"balance_disabled"`, `/balance/*` is a 404, and the dossier,
 *   labels and old balance buttons are today's.
 *
 * Never gated: the webhook step for a PaymentIntent that carries the balance marker — a payment already made is
 * always recorded. Unmarked Stripe events are handled exactly as before.
 */
export function balanceEnabled(): boolean {
  return isOn(process.env.DFY_SAVED_CARD_BALANCE_ENABLED);
}

/**
 * The one-month guarantee screen (brief 08 §8; plan `BUILD/plans/08-plan.md` §7). **Server only** — not inlined in
 * `next.config.mjs`: the page and the two actions read it on the server.
 *
 * While off:
 * - `/admin/guarantees` shows today's form (G1–G5 and the G4 gate) and `recordGuarantee` behaves as today.
 * - 08b's family lookup refuses with `"one_month_guarantee_disabled"` before any read.
 *
 * While on: the form offers money back (G2) and "we keep looking" (G5) only; G1, G3 and G4 are refused with
 * `"promise_retired"` before any read, and G5 is saved with no payout.
 */
export function oneMonthGuaranteeEnabled(): boolean {
  return isOn(process.env.ONE_MONTH_GUARANTEE_ENABLED);
}
