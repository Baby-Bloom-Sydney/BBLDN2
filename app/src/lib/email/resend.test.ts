/**
 * F-6 (BB-wave2-231126/f6): the shared email sender never writes a recipient's address to the server log. A fake
 * address is planted in the input and in every error the provider or the database can return; nothing logged may
 * contain it. The log still names the email type, the user id and the error's code, and the caller and the
 * `email_logs` row still get the full error message.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { inspect } from "node:util";

const ADDRESS = "parent@example.test";
const USER_ID = "00000000-0000-4000-8000-000000000001";
const TYPE = "welcome_parent";

const h = vi.hoisted(() => ({
  send: vi.fn(),
  batchSend: vi.fn(),
  insert: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: h.send };
    batch = { send: h.batchSend };
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: h.createAdminClient }));

import { sendEmail, sendBatchEmails } from "./resend";

const providerError = { name: "validation_error", statusCode: 422, message: `Invalid \`to\` field: ${ADDRESS}` };
const one = { to: ADDRESS, subject: "Hello", html: "<p>Hi</p>", emailType: TYPE, recipientUserId: USER_ID };

let spies: ReadonlyArray<ReturnType<typeof vi.spyOn>> = [];

/** Everything written to the console, objects expanded in full. */
function logged(): string {
  return spies
    .flatMap((spy) => spy.mock.calls)
    .flat()
    .map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null })))
    .join("\n");
}

beforeEach(() => {
  vi.unstubAllEnvs();
  h.send.mockReset();
  h.batchSend.mockReset();
  h.insert.mockReset().mockResolvedValue({ error: null });
  h.createAdminClient.mockReset().mockReturnValue({ from: () => ({ insert: h.insert }) });
  spies = (["log", "error", "warn"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});

afterEach(() => {
  spies.forEach((spy) => spy.mockRestore());
  vi.unstubAllEnvs();
});

describe("sendEmail — the server log never carries the address", () => {
  it("dry run: names the type and the user, not the address", async () => {
    vi.stubEnv("EMAIL_DEV_DRY_RUN", "true");
    await sendEmail(one);
    expect(logged()).not.toContain(ADDRESS);
    expect(logged()).toContain(TYPE);
    expect(logged()).toContain(USER_ID);
  });

  it("sent: names the type, the user and the message id, not the address", async () => {
    h.send.mockResolvedValue({ data: { id: "msg_1" }, error: null });
    await sendEmail(one);
    expect(logged()).not.toContain(ADDRESS);
    expect(logged()).toContain(TYPE);
    expect(logged()).toContain(USER_ID);
    expect(logged()).toContain("msg_1");
  });

  it("sent with no user id: still no address", async () => {
    h.send.mockResolvedValue({ data: { id: "msg_2" }, error: null });
    await sendEmail({ ...one, recipientUserId: undefined, to: [ADDRESS, "second@example.test"] });
    expect(logged()).not.toContain(ADDRESS);
    expect(logged()).not.toContain("second@example.test");
    expect(logged()).toContain(TYPE);
  });

  it("provider error: logs its code, not the object or its message; the caller and the row keep the message", async () => {
    h.send.mockResolvedValue({ data: null, error: providerError });
    const result = await sendEmail(one);
    expect(logged()).not.toContain(ADDRESS);
    expect(logged()).toContain("validation_error");
    expect(logged()).toContain(TYPE);
    expect(result).toEqual({ success: false, error: providerError.message });
    expect(h.insert).toHaveBeenCalledWith(expect.objectContaining({ error_message: providerError.message }));
  });

  it("thrown error: logs its name, not its message", async () => {
    h.send.mockRejectedValue(new TypeError(`fetch failed for ${ADDRESS}`));
    const result = await sendEmail(one);
    expect(logged()).not.toContain(ADDRESS);
    expect(logged()).toContain("TypeError");
    expect(result.error).toBe(`fetch failed for ${ADDRESS}`);
  });

  it("email_logs insert rejected: logs the database code, not the failing row", async () => {
    h.send.mockResolvedValue({ data: { id: "msg_3" }, error: null });
    h.insert.mockResolvedValue({
      error: {
        code: "23514",
        message: 'new row for relation "email_logs" violates check constraint "email_logs_email_type_check"',
        details: `Failing row contains (${USER_ID}, ${ADDRESS}, ${TYPE}).`,
        hint: null,
      },
    });
    await sendEmail(one);
    expect(logged()).not.toContain(ADDRESS);
    expect(logged()).toContain("23514");
    expect(logged()).toContain(TYPE);
  });

  it("email_logs write throws: logs the error's name, not its message", async () => {
    h.send.mockResolvedValue({ data: { id: "msg_4" }, error: null });
    h.createAdminClient.mockImplementation(() => {
      throw new Error(`could not write ${ADDRESS}`);
    });
    await sendEmail(one);
    expect(logged()).not.toContain(ADDRESS);
    expect(logged()).toContain("Error");
  });
});

describe("sendBatchEmails — the server log never carries an address", () => {
  const batch = [one, { ...one, to: "second@example.test" }];

  it("provider error: logs its code, not the object or its message", async () => {
    h.batchSend.mockResolvedValue({ data: null, error: { ...providerError, message: `Bad: ${ADDRESS}` } });
    const result = await sendBatchEmails(batch);
    expect(logged()).not.toContain(ADDRESS);
    expect(logged()).toContain("validation_error");
    expect(result).toEqual({ sent: 0, failed: 2 });
  });

  it("thrown error: logs its name, not its message", async () => {
    h.batchSend.mockRejectedValue(new Error(`socket closed sending to ${ADDRESS}`));
    const result = await sendBatchEmails(batch);
    expect(logged()).not.toContain(ADDRESS);
    expect(logged()).toContain("Error");
    expect(result).toEqual({ sent: 0, failed: 2 });
  });

  it("dry run and success: counts only", async () => {
    h.batchSend.mockResolvedValue({ data: { data: [{ id: "a" }, { id: "b" }] }, error: null });
    await sendBatchEmails(batch);
    vi.stubEnv("EMAIL_DEV_DRY_RUN", "true");
    await sendBatchEmails(batch);
    expect(logged()).not.toContain(ADDRESS);
    expect(logged()).not.toContain("second@example.test");
  });
});
