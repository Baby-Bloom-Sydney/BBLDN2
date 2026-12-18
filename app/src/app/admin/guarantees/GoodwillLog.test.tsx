/**
 * `GoodwillLog` (plan 08 row `GoodwillLog.tsx`; brief 08 §0.8; wording §5d "Goodwill log", shown as the "Placement
 * Guarantee" lines per F-10): 07's live goodwill lines, newest first, each linking to the family's bill. A second
 * table in the same `Card` pattern. BB-wave2-231126/b08, 2026-12-18.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { GoodwillEntry } from "@/lib/guarantees/read-goodwill";
import { GoodwillLog } from "./GoodwillLog";

const AHMED = "b0800000-0000-4000-8000-000000000212";
const OLIVIA = "b0800000-0000-4000-8000-000000000211";

const AHMED_LINE: GoodwillEntry = {
  id: "b0800000-0000-4000-8000-000000000601", createdAt: "2027-02-22T10:00:00.000Z", parentUserId: AHMED, familyLabel: "Ahmed family",
  nannyName: "Mia Jones", amountPence: 30_000, reason: "Mia's first week, after the first nanny didn't work out", addedBy: "BAI",
};
const HARTLEY_LINE: GoodwillEntry = {
  id: "b0800000-0000-4000-8000-000000000602", createdAt: "2027-02-10T10:00:00.000Z", parentUserId: OLIVIA, familyLabel: "Hartley family",
  nannyName: "—", amountPence: 45_000, reason: "Extra trial week", addedBy: "—",
};

afterEach(cleanup);

const table = () => screen.getByRole("table", { name: "Placement Guarantee lines, newest first" });
const bodyRows = () => within(table()).getAllByRole("row").slice(1);

describe("GoodwillLog", () => {
  it("heads the section and says where lines are added", () => {
    render(<GoodwillLog log={{ status: "ok", truncated: false, entries: [AHMED_LINE] }} limit={500} />);
    expect(screen.getByRole("heading", { level: 2, name: "Placement Guarantee lines" })).toBeTruthy();
    expect(screen.getByText("Added on each family's bill. To add one, open the family's bill.")).toBeTruthy();
  });

  it("lists each line: date, family, nanny, amount, reason, added by, in the order read", () => {
    render(<GoodwillLog log={{ status: "ok", truncated: false, entries: [AHMED_LINE, HARTLEY_LINE] }} limit={500} />);
    expect(within(table()).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Date", "Family", "Nanny", "Amount", "Reason", "Added by"]);
    expect(within(bodyRows()[0] as HTMLElement).getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "22 Feb 2027", "Ahmed family", "Mia Jones", "£300.00", "Mia's first week, after the first nanny didn't work out", "BAI",
    ]);
    expect(within(bodyRows()[1] as HTMLElement).getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "10 Feb 2027", "Hartley family", "—", "£450.00", "Extra trial week", "—",
    ]);
    expect(screen.queryByText("Showing the newest 500.")).toBeNull();
  });

  it("links each family to its bill", () => {
    render(<GoodwillLog log={{ status: "ok", truncated: false, entries: [AHMED_LINE] }} limit={500} />);
    const link = screen.getByRole("link", { name: "Open the Ahmed family's bill" });
    expect(link.getAttribute("href")).toBe(`/admin/users/${AHMED}/subscription`);
    expect(link.textContent).toBe("Ahmed family");
  });

  it("none yet", () => {
    render(<GoodwillLog log={{ status: "ok", truncated: false, entries: [] }} limit={500} />);
    expect(screen.getByText("No Placement Guarantee lines yet.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("a failed read: red, no table", () => {
    render(<GoodwillLog log={{ status: "failed" }} limit={500} />);
    const failed = screen.getByText("Could not read Placement Guarantee lines — try again");
    expect(failed.className).toContain("text-red-700");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("No Placement Guarantee lines yet.")).toBeNull();
  });

  it("at the cap: says only the newest are shown", () => {
    render(<GoodwillLog log={{ status: "ok", truncated: true, entries: [AHMED_LINE] }} limit={500} />);
    expect(screen.getByText("Showing the newest 500.")).toBeTruthy();
  });
});
