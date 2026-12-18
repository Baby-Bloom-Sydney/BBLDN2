/**
 * Unit 5b (BB-LDN-5b-151026) — the feature hide switches (P-23, Stage 5). `SHARE_LOOP_ENABLED` is off unless the
 * env var is the literal "true" (trimmed); while off, everything the share loop gated counts as unlocked.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, afterEach, vi } from "vitest";
import { shareLoopEnabled, isShareUnlocked, babysittingEnabled, callBookingEnabled, cohortsEnabled } from "./flags";
// Brief 06 (BB-wave1-041126/06a-build): its own import line, so later briefs add theirs without a merge conflict.
import { nannyInvoicesEnabled } from "./flags";
// Brief 03 (BB-wave2-231126/03-build): its own import line, as above.
import { depositLinkEnabled } from "./flags";
// Brief 05 (BB-wave2-231126/05-build): its own import line, as above.
import { justcallWebhookEnabled } from "./flags";
// Brief 05, PR 05b: its own import line, as above.
import { justcallEnabled } from "./flags";
// Brief 07 (BB-wave2-231126/07-build): its own import line, as above.
import { balanceEnabled } from "./flags";
// Brief 08 (BB-wave2-231126/b08): its own import line, as above.
import { oneMonthGuaranteeEnabled } from "./flags";

afterEach(() => vi.unstubAllEnvs());

describe("shareLoopEnabled()", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["false", "false"],
    ["TRUE (case matters)", "TRUE"],
    ["1", "1"],
    ["typo", "ture"],
  ])("off when %s", (_label, value) => {
    vi.stubEnv("SHARE_LOOP_ENABLED", value as string);
    expect(shareLoopEnabled()).toBe(false);
  });

  it("on only for the literal \"true\" (trimmed)", () => {
    vi.stubEnv("SHARE_LOOP_ENABLED", " true\n");
    expect(shareLoopEnabled()).toBe(true);
  });

  it("is read at call time", () => {
    vi.stubEnv("SHARE_LOOP_ENABLED", "");
    expect(shareLoopEnabled()).toBe(false);
    vi.stubEnv("SHARE_LOOP_ENABLED", "true");
    expect(shareLoopEnabled()).toBe(true);
  });
});

describe("isShareUnlocked() — the shareUnlocked rule", () => {
  it.each([[false], [null], [undefined], [true]])(
    "loop off → unlocked whatever visible_in_bsr is (%s)",
    (visibleInBsr) => {
      vi.stubEnv("SHARE_LOOP_ENABLED", "");
      expect(isShareUnlocked(visibleInBsr)).toBe(true);
    },
  );

  it("loop on → unlocked only when visible_in_bsr is true", () => {
    vi.stubEnv("SHARE_LOOP_ENABLED", "true");
    expect(isShareUnlocked(true)).toBe(true);
    expect(isShareUnlocked(false)).toBe(false);
    expect(isShareUnlocked(null)).toBe(false);
    expect(isShareUnlocked(undefined)).toBe(false);
  });
});

// Unit 5c (BB-LDN-5c-151026) — the babysitting line (Stage 5 ruling 1, N-1).
describe("babysittingEnabled()", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["false", "false"],
    ["TRUE (case matters)", "TRUE"],
    ["1", "1"],
  ])("off when %s", (_label, value) => {
    vi.stubEnv("BABYSITTING_ENABLED", value as string);
    expect(babysittingEnabled()).toBe(false);
  });

  it("on only for the literal \"true\" (trimmed), read at call time", () => {
    vi.stubEnv("BABYSITTING_ENABLED", "");
    expect(babysittingEnabled()).toBe(false);
    vi.stubEnv("BABYSITTING_ENABLED", " true\n");
    expect(babysittingEnabled()).toBe(true);
  });

  it("is independent of the share-loop switch", () => {
    vi.stubEnv("SHARE_LOOP_ENABLED", "true");
    vi.stubEnv("BABYSITTING_ENABLED", "");
    expect(babysittingEnabled()).toBe(false);
  });
});

describe("callBookingEnabled() — brief 04 (CALL_BOOKING_ENABLED)", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["false", "false"],
    ["TRUE (case matters)", "TRUE"],
    ["1", "1"],
    ["a typo", "ture"],
  ])("off when %s", (_label, value) => {
    vi.stubEnv("CALL_BOOKING_ENABLED", value as string);
    expect(callBookingEnabled()).toBe(false);
  });

  it("on only for the literal \"true\" (trimmed), read at call time", () => {
    vi.stubEnv("CALL_BOOKING_ENABLED", "");
    expect(callBookingEnabled()).toBe(false);
    vi.stubEnv("CALL_BOOKING_ENABLED", " true\n");
    expect(callBookingEnabled()).toBe(true);
  });

  it("is independent of the other switches", () => {
    vi.stubEnv("BABYSITTING_ENABLED", "true");
    vi.stubEnv("CALL_BOOKING_ENABLED", "");
    expect(callBookingEnabled()).toBe(false);
  });
});

describe("cohortsEnabled() — brief 02 (COHORTS_ENABLED)", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["false", "false"],
    ["TRUE (case matters)", "TRUE"],
    ["1", "1"],
    ["a typo", "ture"],
  ])("off when %s", (_label, value) => {
    vi.stubEnv("COHORTS_ENABLED", value as string);
    expect(cohortsEnabled()).toBe(false);
  });

  it("on only for the literal \"true\" (trimmed), read at call time", () => {
    vi.stubEnv("COHORTS_ENABLED", "");
    expect(cohortsEnabled()).toBe(false);
    vi.stubEnv("COHORTS_ENABLED", " true\n");
    expect(cohortsEnabled()).toBe(true);
  });

  it("is independent of the other switches", () => {
    vi.stubEnv("CALL_BOOKING_ENABLED", "true");
    vi.stubEnv("COHORTS_ENABLED", "");
    expect(cohortsEnabled()).toBe(false);
  });
});

describe("nannyInvoicesEnabled() — brief 06 (NANNY_INVOICES_ENABLED)", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["false", "false"],
    ["TRUE (case matters)", "TRUE"],
    ["1", "1"],
    ["a typo", "ture"],
  ])("off when %s", (_label, value) => {
    vi.stubEnv("NANNY_INVOICES_ENABLED", value as string);
    expect(nannyInvoicesEnabled()).toBe(false);
  });

  it("on only for the literal \"true\" (trimmed), read at call time", () => {
    vi.stubEnv("NANNY_INVOICES_ENABLED", "");
    expect(nannyInvoicesEnabled()).toBe(false);
    vi.stubEnv("NANNY_INVOICES_ENABLED", " true\n");
    expect(nannyInvoicesEnabled()).toBe(true);
  });

  it("is independent of the other switches", () => {
    vi.stubEnv("COHORTS_ENABLED", "true");
    vi.stubEnv("CALL_BOOKING_ENABLED", "true");
    vi.stubEnv("NANNY_INVOICES_ENABLED", "");
    expect(nannyInvoicesEnabled()).toBe(false);
    vi.stubEnv("NANNY_INVOICES_ENABLED", "true");
    vi.stubEnv("COHORTS_ENABLED", "");
    expect(cohortsEnabled()).toBe(false);
    expect(nannyInvoicesEnabled()).toBe(true);
  });
});

describe("depositLinkEnabled() — brief 03 (DEPOSIT_LINK_ENABLED, needs COHORTS_ENABLED)", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["false", "false"],
    ["TRUE (case matters)", "TRUE"],
    ["1", "1"],
    ["a typo", "ture"],
  ])("off when %s, even with cohorts on", (_label, value) => {
    vi.stubEnv("COHORTS_ENABLED", "true");
    vi.stubEnv("DEPOSIT_LINK_ENABLED", value as string);
    expect(depositLinkEnabled()).toBe(false);
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["TRUE", "TRUE"],
    ["1", "1"],
  ])("off when DEPOSIT_LINK_ENABLED is \"true\" but COHORTS_ENABLED is %s", (_label, value) => {
    vi.stubEnv("DEPOSIT_LINK_ENABLED", "true");
    vi.stubEnv("COHORTS_ENABLED", value as string);
    expect(depositLinkEnabled()).toBe(false);
  });

  it("on only when both are the literal \"true\" (trimmed)", () => {
    vi.stubEnv("DEPOSIT_LINK_ENABLED", " true\n");
    vi.stubEnv("COHORTS_ENABLED", "true");
    expect(depositLinkEnabled()).toBe(true);
  });

  it("is read at call time: flipping either switch between calls flips it", () => {
    vi.stubEnv("DEPOSIT_LINK_ENABLED", "");
    vi.stubEnv("COHORTS_ENABLED", "true");
    expect(depositLinkEnabled()).toBe(false);
    vi.stubEnv("DEPOSIT_LINK_ENABLED", "true");
    expect(depositLinkEnabled()).toBe(true);
    vi.stubEnv("COHORTS_ENABLED", "");
    expect(depositLinkEnabled()).toBe(false);
    vi.stubEnv("COHORTS_ENABLED", "true");
    expect(depositLinkEnabled()).toBe(true);
  });

  it("does not turn cohorts on by itself", () => {
    vi.stubEnv("DEPOSIT_LINK_ENABLED", "true");
    vi.stubEnv("COHORTS_ENABLED", "");
    expect(cohortsEnabled()).toBe(false);
  });
});

describe("justcallWebhookEnabled() — brief 05 (JUSTCALL_WEBHOOK_ENABLED, needs CALL_BOOKING_ENABLED)", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["false", "false"],
    ["TRUE (case matters)", "TRUE"],
    ["1", "1"],
    ["a typo", "ture"],
  ])("off when %s, even with call booking on", (_label, value) => {
    vi.stubEnv("CALL_BOOKING_ENABLED", "true");
    vi.stubEnv("JUSTCALL_WEBHOOK_ENABLED", value as string);
    expect(justcallWebhookEnabled()).toBe(false);
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["TRUE", "TRUE"],
    ["1", "1"],
  ])("off when JUSTCALL_WEBHOOK_ENABLED is \"true\" but CALL_BOOKING_ENABLED is %s", (_label, value) => {
    vi.stubEnv("JUSTCALL_WEBHOOK_ENABLED", "true");
    vi.stubEnv("CALL_BOOKING_ENABLED", value as string);
    expect(justcallWebhookEnabled()).toBe(false);
  });

  it("on only when both are the literal \"true\" (trimmed)", () => {
    vi.stubEnv("JUSTCALL_WEBHOOK_ENABLED", " true\n");
    vi.stubEnv("CALL_BOOKING_ENABLED", "true");
    expect(justcallWebhookEnabled()).toBe(true);
  });

  it("is read at call time: flipping either switch between calls flips it", () => {
    vi.stubEnv("JUSTCALL_WEBHOOK_ENABLED", "");
    vi.stubEnv("CALL_BOOKING_ENABLED", "true");
    expect(justcallWebhookEnabled()).toBe(false);
    vi.stubEnv("JUSTCALL_WEBHOOK_ENABLED", "true");
    expect(justcallWebhookEnabled()).toBe(true);
    vi.stubEnv("CALL_BOOKING_ENABLED", "");
    expect(justcallWebhookEnabled()).toBe(false);
  });

  it("does not turn call booking on by itself", () => {
    vi.stubEnv("JUSTCALL_WEBHOOK_ENABLED", "true");
    vi.stubEnv("CALL_BOOKING_ENABLED", "");
    expect(callBookingEnabled()).toBe(false);
  });

  it("is server only: next.config.mjs does not inline it", () => {
    const config = readFileSync(path.resolve(__dirname, "../../../next.config.mjs"), "utf8");
    expect(config).not.toContain("JUSTCALL_WEBHOOK_ENABLED");
    expect(config).not.toContain("JUSTCALL_API");
  });
});

describe("justcallEnabled() — brief 05 PR 05b, the dialer (JUSTCALL_ENABLED, needs CALL_BOOKING_ENABLED)", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["false", "false"],
    ["TRUE (case matters)", "TRUE"],
    ["1", "1"],
    ["a typo", "ture"],
  ])("off when %s, even with call booking on", (_label, value) => {
    vi.stubEnv("CALL_BOOKING_ENABLED", "true");
    vi.stubEnv("JUSTCALL_ENABLED", value as string);
    expect(justcallEnabled()).toBe(false);
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["TRUE", "TRUE"],
  ])("off when JUSTCALL_ENABLED is \"true\" but CALL_BOOKING_ENABLED is %s", (_label, value) => {
    vi.stubEnv("JUSTCALL_ENABLED", "true");
    vi.stubEnv("CALL_BOOKING_ENABLED", value as string);
    expect(justcallEnabled()).toBe(false);
  });

  it("on only when both are the literal \"true\" (trimmed), read at call time", () => {
    vi.stubEnv("JUSTCALL_ENABLED", " true\n");
    vi.stubEnv("CALL_BOOKING_ENABLED", "true");
    expect(justcallEnabled()).toBe(true);
    vi.stubEnv("CALL_BOOKING_ENABLED", "");
    expect(justcallEnabled()).toBe(false);
  });

  it("the two JustCall switches are separate: either one on leaves the other off", () => {
    vi.stubEnv("CALL_BOOKING_ENABLED", "true");
    vi.stubEnv("JUSTCALL_ENABLED", "true");
    vi.stubEnv("JUSTCALL_WEBHOOK_ENABLED", "");
    expect([justcallEnabled(), justcallWebhookEnabled()]).toEqual([true, false]);
    vi.stubEnv("JUSTCALL_ENABLED", "");
    vi.stubEnv("JUSTCALL_WEBHOOK_ENABLED", "true");
    expect([justcallEnabled(), justcallWebhookEnabled()]).toEqual([false, true]);
  });

  it("is inlined for the client: next.config.mjs passes JUSTCALL_ENABLED through, and no JustCall secret", () => {
    const config = readFileSync(path.resolve(__dirname, "../../../next.config.mjs"), "utf8");
    expect(config).toContain('JUSTCALL_ENABLED: process.env.JUSTCALL_ENABLED ?? ""');
    expect(config).not.toContain("JUSTCALL_API");
    expect(config).not.toContain("JUSTCALL_WEBHOOK_URL");
  });
});

describe("balanceEnabled()", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["false", "false"],
    ["TRUE (case matters)", "TRUE"],
    ["1", "1"],
    ["a typo", "ture"],
  ])("off when %s", (_label, value) => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", value as string);
    expect(balanceEnabled()).toBe(false);
  });

  it("on only for the literal \"true\" (trimmed), read at call time", () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", " true\n");
    expect(balanceEnabled()).toBe(true);
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "");
    expect(balanceEnabled()).toBe(false);
  });

  it("stands alone: the deposit, cohort and invoice switches neither turn it on nor off", () => {
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    vi.stubEnv("DEPOSIT_LINK_ENABLED", "");
    vi.stubEnv("COHORTS_ENABLED", "");
    vi.stubEnv("NANNY_INVOICES_ENABLED", "");
    expect(balanceEnabled()).toBe(true);
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "");
    vi.stubEnv("DEPOSIT_LINK_ENABLED", "true");
    vi.stubEnv("COHORTS_ENABLED", "true");
    vi.stubEnv("NANNY_INVOICES_ENABLED", "true");
    expect(balanceEnabled()).toBe(false);
  });

  it("server only: next.config.mjs does not contain it", () => {
    const config = readFileSync(path.resolve(__dirname, "../../../next.config.mjs"), "utf8");
    expect(config).not.toContain("DFY_SAVED_CARD_BALANCE_ENABLED");
  });
});

describe("oneMonthGuaranteeEnabled()", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["false", "false"],
    ["TRUE (case matters)", "TRUE"],
    ["1", "1"],
    ["a typo", "ture"],
  ])("off when %s", (_label, value) => {
    vi.stubEnv("ONE_MONTH_GUARANTEE_ENABLED", value as string);
    expect(oneMonthGuaranteeEnabled()).toBe(false);
  });

  it("on only for the literal \"true\" (trimmed), read at call time", () => {
    vi.stubEnv("ONE_MONTH_GUARANTEE_ENABLED", " true\n");
    expect(oneMonthGuaranteeEnabled()).toBe(true);
    vi.stubEnv("ONE_MONTH_GUARANTEE_ENABLED", "");
    expect(oneMonthGuaranteeEnabled()).toBe(false);
  });

  it("stands alone: the balance, deposit and invoice switches neither turn it on nor off", () => {
    vi.stubEnv("ONE_MONTH_GUARANTEE_ENABLED", "true");
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "");
    vi.stubEnv("DEPOSIT_LINK_ENABLED", "");
    vi.stubEnv("NANNY_INVOICES_ENABLED", "");
    expect(oneMonthGuaranteeEnabled()).toBe(true);
    vi.stubEnv("ONE_MONTH_GUARANTEE_ENABLED", "");
    vi.stubEnv("DFY_SAVED_CARD_BALANCE_ENABLED", "true");
    vi.stubEnv("DEPOSIT_LINK_ENABLED", "true");
    vi.stubEnv("NANNY_INVOICES_ENABLED", "true");
    expect(oneMonthGuaranteeEnabled()).toBe(false);
  });

  it("server only: next.config.mjs does not contain it", () => {
    const config = readFileSync(path.resolve(__dirname, "../../../next.config.mjs"), "utf8");
    expect(config).not.toContain("ONE_MONTH_GUARANTEE_ENABLED");
  });
});
