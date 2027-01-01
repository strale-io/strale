import { describe, expect, it } from "vitest";
import { inputRefusal } from "../capability-refusal.js";
import { UpstreamUnavailableError } from "../upstream-result.js";
import { composeMail } from "./mail.js";
import { certificateStage, readUptime, readUptimeError } from "./verdict.js";

const answered = (code: number) => readUptime({ status: "up", status_code: code, latency_ms: 80 });
const failed = (error: string) => readUptime({ status: "down", status_code: null, latency_ms: 10, error });

describe("what an answer says about the site", () => {
  it.each([200, 204, 301, 400, 401, 403, 429])("HTTP %i is up: the site answered", (code) => {
    expect(answered(code)).toEqual({ kind: "up", code, ms: 80 });
  });
  it.each([404, 410, 500, 503])("HTTP %i is down, and proves itself", (code) => {
    expect(answered(code)).toMatchObject({ kind: "down", code, needsProof: false, reason: `It answered with an error (HTTP ${code}).` });
  });
  it.each([
    ["timeout", "It did not answer in time."],
    ["fetch failed (ENOTFOUND)", "Its address could not be found (DNS)."],
    ["fetch failed (CERT_HAS_EXPIRED)", "Browsers do not accept its certificate."],
    ["fetch failed (ECONNREFUSED)", "It refused the connection."],
    ["the site kept redirecting (more than 10 redirects)", "It redirects in a circle."],
    ["something with https://user:secret@host/ in it", "It could not be reached."],
  ])("'%s' is down only if our own network works", (error, reason) => {
    expect(failed(error)).toMatchObject({ kind: "down", needsProof: true, reason });
  });
});

describe("what was thrown instead of an answer", () => {
  const thrown = (o: { targetFault: boolean; retryable: boolean }) => readUptimeError(new UpstreamUnavailableError("the requested site", "no answer", { code: "EAI_AGAIN", ...o }));
  it("a name that cannot be looked up is down if other names can be", () => {
    expect(thrown({ targetFault: true, retryable: true })).toMatchObject({ kind: "down", needsProof: true });
  });
  it("never blames the site for our own machine", () => {
    expect(thrown({ targetFault: false, retryable: true })).toEqual({ kind: "unknown", problem: null });
    expect(readUptimeError(new Error("bug"))).toEqual({ kind: "unknown", problem: null });
  });
  it("tells the customer what they can change", () => {
    expect(thrown({ targetFault: true, retryable: false })).toMatchObject({ kind: "unknown", problem: expect.stringContaining("no answer") });
    expect(readUptimeError(inputRefusal("'url' must be public.", "url", "Send another."))).toEqual({ kind: "unknown", problem: "'url' must be public." });
  });
});

describe("when a certificate is worth a mail", () => {
  const now = new Date("2027-01-01T00:00:00Z");
  const at = (days: number) => new Date(now.getTime() + days * 86_400_000);
  const stage = (left: number, life = 90) => certificateStage(at(left - life), at(left), now);
  it("at 14, 7 and 1 day, and when it has ended", () => {
    expect([60, 14.5, 14, 8, 7, 2, 1, 0.5, 0, -3].map((d) => stage(d))).toEqual([null, null, 14, 14, 7, 7, 1, 1, 0, 0]);
  });
  it("not in the first two thirds of a certificate that lives six days", () => {
    expect([6, 4, 2.1].map((d) => stage(d, 6.6))).toEqual([null, null, 7]);
  });
});

describe("the email", () => {
  const now = new Date("2027-01-01T12:00:00Z");
  const down = { kind: "down" as const, site: "shop.example", reason: "It refused the connection.", since: "2027-01-01T11:58:10.123+00:00" };
  it("says what happened and since when", () => {
    const mail = composeMail([down], { now });
    expect(mail.subject).toBe("shop.example is down");
    expect(mail.text).toContain("It refused the connection. First seen: 1 January 2027, 11:58 UTC. We checked twice before writing.");
  });
  it("says from when to when once it is up", () => {
    const mail = composeMail([{ kind: "up", site: "shop.example", since: down.since, until: "2027-01-01T12:10:00Z" }], { now });
    expect(mail).toMatchObject({ subject: "shop.example is up again" });
    expect(mail.text).toContain("It was down from 1 January 2027, 11:58 UTC to 1 January 2027, 12:10 UTC.");
  });
  it.each([["2027-01-08T13:00:00Z", "ends in 7 days"], ["2027-01-02T13:00:00Z", "ends in 1 day"], ["2027-01-01T13:00:00Z", "ends within a day"], ["2026-12-31T13:00:00Z", "has ended"]])(
    "counts the days of a certificate: %s %s", (validTo, words) => {
      expect(composeMail([{ kind: "certificate", site: "shop.example", validTo }], { now }).subject).toBe(`The certificate of shop.example ${words}`);
    });
  it("says when it is the last of the day", () => {
    expect(composeMail([down], { now }).text).not.toContain("last alert");
    expect(composeMail([down], { now, lastToday: true }).text).toContain("This is the last alert we email you today, because something keeps changing. News after this waits until midnight UTC and then comes in one email.");
  });
  it("puts several updates in one mail", () => {
    const mail = composeMail([down, { ...down, site: "blog.example" }], { now });
    expect(mail.subject).toBe("2 updates about your websites");
    expect(mail.text).toContain("shop.example is down\n");
    expect(mail.text).toContain("blog.example is down\n");
  });
});
