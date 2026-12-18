/**
 * Resolves the post-auth redirect target when a `?invite={token}` query
 * param is present. The validation regex MUST match the canonical token
 * format (Crockford-like, XXXX-XXXX) so an attacker can't paste a
 * scheme-prefixed string or path fragment to hijack the redirect.
 *
 * Kept in sync with `lib/invite/extract-token.ts → TOKEN_PATH_REGEX`
 * and `lib/actions/bapp/child-invites.ts → TOKEN_FORMAT_REGEX` (`lib/invite/signup-stamp.ts` uses this one) —
 * change all three together if the token shape ever evolves.
 */

export const INVITE_TOKEN_REGEX = /^[A-HJKMN-Z2-9]{4}-[A-HJKMN-Z2-9]{4}$/;

export function resolveInviteRedirect(
  rawToken: string | null,
  defaultRedirect: string,
): string {
  if (typeof rawToken !== "string" || !INVITE_TOKEN_REGEX.test(rawToken)) {
    return defaultRedirect;
  }
  // `?auto=1` tells the invite landing client to fire `connect`
  // automatically once mounted — sign-in/sign-up via an invite link is
  // implicit consent to claim it, so the second "Connect" tap was just
  // friction. Switch-ack and other gates still hold the auto path back
  // when present.
  return `/invite/${rawToken}?auto=1`;
}

/** A dummy origin to resolve against; `https` so `\` reads as `/`, as in a browser. */
const SAME_ORIGIN_BASE = new URL("https://internal-path.invalid");

/**
 * Same-origin redirect guard for any user-supplied `?redirect=` param.
 * Accepts only absolute paths (starting with `/`) that a browser resolves
 * to this site; rejects scheme-relative URLs (`//evil.com`), absolute URLs,
 * and anything non-string. Pair with `resolveInviteRedirect` so an attacker
 * can't bypass the invite check by also setting `?redirect=https://evil.com`.
 *
 * F-5 (BB-wave2-231126/f5): a browser strips tabs and newlines and reads
 * `\` as `/`, so `/\t/evil.com` becomes `//evil.com`. The value is resolved
 * the way a browser would and kept only if it stays on the same origin
 * (as `lib/calls/next-path.ts` does).
 */
export function isSafeInternalPath(value: string | null): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value[0] !== "/") return false;
  try {
    return new URL(value, SAME_ORIGIN_BASE).origin === SAME_ORIGIN_BASE.origin;
  } catch {
    return false;
  }
}
