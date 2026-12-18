/**
 * F-5 (BB-wave2-231126/f5): after sign-in the page follows `?redirect=` only when it stays on this site. A tab or
 * newline smuggled into it (`%2F%09%2Fevil.com`) is stripped by the browser, turning the path into `//evil.com`; the
 * page must fall back to the role's default instead. A real internal path, with its query and hash, is still followed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({
  search: "",
  push: vi.fn(),
  signIn: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: h.push, refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(h.search),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: vi.fn() } }) }));
vi.mock("@/lib/auth/actions", () => ({ signIn: h.signIn }));

import LoginPage from "./page";

const ROLE_DEFAULT = "/parent";

async function signInWith(search: string): Promise<string> {
  h.search = search;
  render(<LoginPage />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Email"), "parent@example.test");
  await user.type(screen.getByLabelText("Password"), "not-a-real-password");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(h.push).toHaveBeenCalledTimes(1));
  return h.push.mock.calls[0][0] as string;
}

describe("/login — the post-sign-in redirect stays on this site", () => {
  beforeEach(() => {
    h.push.mockReset();
    h.signIn.mockReset();
    h.signIn.mockResolvedValue({ redirectTo: ROLE_DEFAULT });
  });

  it.each([
    ["a tab", "redirect=%2F%09%2Fevil.com"],
    ["a newline", "redirect=%2F%0A%2Fevil.com"],
    ["a carriage return", "redirect=%2F%0D%2Fevil.com"],
    ["a backslash", "redirect=%2F%5Cevil.com"],
    ["a scheme-relative URL", "redirect=%2F%2Fevil.com"],
  ])("a redirect smuggled with %s goes to the role default", async (_label, search) => {
    expect(await signInWith(search)).toBe(ROLE_DEFAULT);
  });

  it("a real internal redirect with a query string and hash is followed as given", async () => {
    const target = "/parent?t=childcare&s=nannies&v=matches#top";
    expect(await signInWith(`redirect=${encodeURIComponent(target)}`)).toBe(target);
  });
});
