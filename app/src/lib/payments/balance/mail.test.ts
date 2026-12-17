/**
 * The bill's two emails to the family (plan 07 R7, R13): her first name and address are read once from
 * `user_profiles`; a missing or unusable address → `no_email` with nothing sent; a send that fails or throws →
 * `failed`, logged by code only (never an address or a name).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/lib/email/resend", () => ({ sendEmail: mail.send }));

import { SITE_URL } from "@/lib/constants";
import { fakeAdmin, type FakeAdmin } from "@/lib/payments/fake-admin.test-util";
import { familyEmail, sendBillEmail, sendLinkEmail } from "./mail";
import { currentTerms } from "./terms";

const PARENT = "b0700000-0000-4000-8000-000000000011";
const URL = `${SITE_URL}/balance/${"A".repeat(43)}`;

const bill = () => ({
  nannyFirstName: "Sophie", terms: currentTerms(), depositCreditPence: 15_000, firstWeek: { hours: 28, pence: 56_000 },
  goodwill: [], duePence: 79_000, owedBackPence: 0, card: { brand: "visa", last4: "4242" },
});
const link = () => ({ linkCase: "card_declined" as const, duePence: 79_000, card: { brand: "visa", last4: "4242" }, url: URL });

let fake: FakeAdmin;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  mail.send.mockReset();
  mail.send.mockResolvedValue({ success: true, messageId: "dry-run" });
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  log.mockClear();
  fake = fakeAdmin({ user_profiles: { email: "olivia@example.com", first_name: "Olivia" } });
});

describe("sendBillEmail", () => {
  it("sends email B to her address, typed balance_bill, with her name in the body only", async () => {
    expect(await sendBillEmail(fake.client, PARENT, bill())).toBe("sent");
    expect(mail.send).toHaveBeenCalledTimes(1);
    const sent = mail.send.mock.calls[0][0];
    expect(sent).toMatchObject({ to: "olivia@example.com", subject: "Your BabyBloom bill: £790.00", emailType: "balance_bill", recipientUserId: PARENT });
    expect(sent.html).toContain("Hi Olivia,");
    expect(fake.ops[0].filters).toContainEqual(["eq", "user_id", PARENT]);
  });

  it.each([
    ["no profile", null],
    ["no address", { email: null, first_name: "Olivia" }],
    ["a list, not one address", { email: "a@x.com, b@y.com", first_name: null }],
  ])("%s → no_email, nothing sent", async (_label, row) => {
    fake.reads.user_profiles = row;
    expect(await sendBillEmail(fake.client, PARENT, bill())).toBe("no_email");
    expect(mail.send).not.toHaveBeenCalled();
  });

  it("a failed read → failed, nothing sent", async () => {
    fake.readErrors.user_profiles = { message: "down" };
    expect(await sendBillEmail(fake.client, PARENT, bill())).toBe("failed");
    expect(mail.send).not.toHaveBeenCalled();
  });

  it("a send that fails or throws → failed, logged without the address", async () => {
    mail.send.mockResolvedValueOnce({ success: false, error: "olivia@example.com bounced" });
    expect(await sendBillEmail(fake.client, PARENT, bill())).toBe("failed");
    mail.send.mockRejectedValueOnce(new Error("olivia@example.com"));
    expect(await sendBillEmail(fake.client, PARENT, bill())).toBe("failed");
    expect(JSON.stringify(log.mock.calls)).not.toContain("olivia@example.com");
  });
});

describe("sendLinkEmail", () => {
  it("sends email C, typed balance_payment_link, with the bill's link", async () => {
    expect(await sendLinkEmail(fake.client, PARENT, link())).toBe("sent");
    const sent = mail.send.mock.calls[0][0];
    expect(sent).toMatchObject({ to: "olivia@example.com", subject: "Your BabyBloom payment of £790.00 didn't go through", emailType: "balance_payment_link", recipientUserId: PARENT });
    expect(sent.html).toContain(`href="${URL}"`);
  });

  it("no address → no_email", async () => {
    fake.reads.user_profiles = { email: "", first_name: null };
    expect(await sendLinkEmail(fake.client, PARENT, link())).toBe("no_email");
  });
});

describe("familyEmail (for a new Stripe customer)", () => {
  it("her one usable address", async () => {
    expect(await familyEmail(fake.client, PARENT)).toBe("olivia@example.com");
  });

  it("none usable, or a failed read → null", async () => {
    fake.reads.user_profiles = { email: "not an address", first_name: null };
    expect(await familyEmail(fake.client, PARENT)).toBeNull();
    fake.readErrors.user_profiles = { message: "down" };
    expect(await familyEmail(fake.client, PARENT)).toBeNull();
  });
});
