/**
 * The closure receipt's words about an unused balance (DEC-20270102-K): Terms
 * section 4 lets the customer ask for it within 60 days, and the receipt is the
 * only place they are told. The full closure runs against a real database in
 * routes/account-lifecycle.integration.test.ts.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CLOSURE_REFUND_REQUEST_DAYS, unusedBalanceNotice } from "./close-account.js";

const userId = "3f2b7c1e-8d4a-4b6f-9a10-2c5e7d9f1a23";
const notice = (takenCents: number, closedAt: string, callRunning = false) =>
  unusedBalanceNotice({ takenCents, callRunning, userId, closedAt: new Date(closedAt) });

describe("unusedBalanceNotice", () => {
  it("states the amount, the last day, the address and the user_id", () => {
    const n = notice(1234, "2027-01-02T09:30:00.000Z")!;
    expect(n).toMatchObject({ amount_cents: 1234, currency: "EUR", refund_request_deadline: "2027-03-03" });
    for (const part of ["€12.34", "3 March 2027", "petter@strale.io", userId, "minus any top-up bonus credit you received, and never less than zero", "trial credit has no cash value"]) {
      expect(n.message).toContain(part);
    }
    expect(n.message).not.toContain("still running");
  });

  it("gives the limits before the invitation to ask", () => {
    const { message } = notice(200, "2027-01-02T09:30:00.000Z")!;
    const invitation = message.indexOf("You can ask for a refund");
    expect(invitation).toBeGreaterThan(-1);
    for (const limit of ["bonus credit", "trial credit"]) {
      expect(message.indexOf(limit)).toBeGreaterThan(-1);
      expect(message.indexOf(limit)).toBeLessThan(invitation);
    }
  });

  it.each([0, 1234])("says a call was still running, with %i cents left", (takenCents) => {
    const n = notice(takenCents, "2027-01-02T09:30:00.000Z", true)!;
    expect(n).toMatchObject({ amount_cents: takenCents, refund_request_deadline: "2027-03-03" });
    expect(n.message).toContain("A paid call was still running at that time: any amount returned for it is counted when you ask for a refund.");
  });

  it.each([
    ["2027-01-02T00:00:00.000Z", "2027-03-03"],
    ["2027-01-02T23:59:59.999Z", "2027-03-03"],
    ["2028-01-02T12:00:00.000Z", "2028-03-02"], // leap year
    ["2027-11-15T12:00:00.000Z", "2028-01-14"],
  ])("closed %s, last day %s", (closedAt, lastDay) => {
    expect(notice(1, closedAt)!.refund_request_deadline).toBe(lastDay);
  });

  it("says nothing when no positive balance was taken and no call was running", () => {
    expect(notice(0, "2027-01-02T09:30:00.000Z")).toBeUndefined();
    expect(notice(-5, "2027-01-02T09:30:00.000Z")).toBeUndefined();
  });

  it("gives the same number of days as the Terms", () => {
    const terms = readFileSync(fileURLToPath(new URL("../../../web/src/pages/terms.astro", import.meta.url)), "utf8");
    expect(terms.replace(/\s+/g, " ")).toContain(
      `unused wallet balance is refundable on request within ${CLOSURE_REFUND_REQUEST_DAYS} days of closure`,
    );
  });
});
