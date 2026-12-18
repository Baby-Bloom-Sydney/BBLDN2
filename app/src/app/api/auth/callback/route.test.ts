/**
 * F-5 — the sign-in callback follows `next` only when it is a same-site path.
 * Anything else falls through to the role dashboard, as if no `next` was sent.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { createMemoryDb, type MemoryDb } from "../../../../../tests/fakes/memory-supabase";

const h = vi.hoisted(() => ({
  db: null as unknown as MemoryDb,
  exchangeError: null as null | { message: string },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: {
      exchangeCodeForSession: async () => ({ error: h.exchangeError }),
      getUser: async () => ({ data: { user: { id: "u1", email: "a@example.test" } } }),
    },
    from: (t: string) => (h.db.client() as { from: (t: string) => unknown }).from(t),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db.client() }));

import { GET } from "./route";

const ORIGIN = "https://app.example.test";

function call(query: string): Promise<Response> {
  return GET(new NextRequest(`${ORIGIN}/api/auth/callback?${query}`));
}

function target(res: Response): string | null {
  return res.headers.get("location");
}

beforeEach(() => {
  h.exchangeError = null;
  h.db = createMemoryDb({
    user_roles: [{ user_id: "u1", role: "parent" }],
    user_profiles: [{ user_id: "u1", email: "a@example.test" }],
  });
});

describe("GET /api/auth/callback — next", () => {
  it("follows a same-site path such as the password reset page", async () => {
    const res = await call(`code=c&next=${encodeURIComponent("/reset-password")}`);
    expect(target(res)).toBe(`${ORIGIN}/reset-password`);
  });

  it("keeps the query on a same-site path (email-change confirmation)", async () => {
    const next = "/parent/settings?s=contact&email_changed=1";
    const res = await call(`code=c&next=${encodeURIComponent(next)}`);
    expect(target(res)).toBe(`${ORIGIN}${next}`);
  });

  it.each([
    ["a full URL to another site", "https://evil.example"],
    ["a protocol-relative URL", "//evil.example"],
    ["a backslash form", "/\\evil.example"],
    ["a tab-smuggled form", "/\t/evil.example"],
    ["a scheme", "javascript:alert(1)"],
    ["a relative path", "evil"],
  ])("ignores %s and goes to the dashboard", async (_label, next) => {
    const res = await call(`code=c&next=${encodeURIComponent(next)}`);
    expect(target(res)).toBe(`${ORIGIN}/parent`);
  });

  it("goes to the dashboard when no next is sent", async () => {
    const res = await call("code=c");
    expect(target(res)).toBe(`${ORIGIN}/parent`);
  });

  it("sends a failed exchange to the login error page, whatever next says", async () => {
    h.exchangeError = { message: "bad code" };
    const res = await call(`code=c&next=${encodeURIComponent("/reset-password")}`);
    expect(target(res)).toBe(`${ORIGIN}/login?error=auth_failed`);
  });

  it("sends a request with no code to the login error page", async () => {
    const res = await call(`next=${encodeURIComponent("https://evil.example")}`);
    expect(target(res)).toBe(`${ORIGIN}/login?error=auth_failed`);
  });
});
