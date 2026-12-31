import { afterEach, expect, it, vi } from "vitest";
import { LIMIT_LIVE_AT, limitStartNote } from "./free-calls-start.js";

const send = vi.hoisted(() => vi.fn(async (_mail: { text: string; html: string }) => ({ error: null })));
vi.mock("resend", () => ({ Resend: class { emails = { send }; } }));
vi.stubEnv("RESEND_API_KEY", "test");

const { sendLowBalanceEmail, sendZeroBalanceEmail } = await import("./conversion-emails.js");
const usage = { totalCalls: 1, daysSinceSignup: 1, topCapabilities: [], totalSpentCents: 5 };
const to = "someone@customer.test";
const note = limitStartNote(LIMIT_LIVE_AT);
afterEach(() => vi.stubEnv("STRALE_ACCOUNT_FREE_CALL_LIMIT", "on"));


const mails: Array<[string, (limitStart?: string) => Promise<void>]> = [
  ["low balance", (limitStart?: string) => sendLowBalanceEmail(to, 50, usage, null, limitStart)],
  ["empty wallet", (limitStart?: string) => sendZeroBalanceEmail(to, usage, limitStart)],
];
it.each(mails)("%s: says either that free calls are limited or when that starts, never both", async (_name, mail) => {
  await mail();
  await mail(note);
  const [limited, notYet] = send.mock.calls.slice(-2).map(([sent]) => [sent.text, sent.html]);
  for (const body of limited) {
    expect(body).toMatch(/account's (monthly )?free calls/);
    expect(body).not.toContain("1 January 2027");
  }
  for (const body of notYet) {
    expect(body).toContain(note);
    expect(body).not.toMatch(/account's (monthly )?free calls/);
  }
});

it.each(mails)("%s: names no limit while its switch is off", async (_name, mail) => {
  vi.stubEnv("STRALE_ACCOUNT_FREE_CALL_LIMIT", "off");
  await mail();
  await mail(note);
  for (const [sent] of send.mock.calls.slice(-2)) {
    for (const body of [sent.text, sent.html]) {
      expect(body).toContain("Free-tier capabilities");
      expect(body).not.toMatch(/free calls|normal price|limit/);
    }
  }
});
