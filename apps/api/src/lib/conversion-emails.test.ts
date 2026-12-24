import { expect, it, vi } from "vitest";
import { NOTICE_TO_ACCOUNT } from "./free-calls-notice-period.js";

const send = vi.hoisted(() => vi.fn(async (_mail: { text: string; html: string }) => ({ error: null })));
vi.mock("resend", () => ({ Resend: class { emails = { send }; } }));
vi.stubEnv("RESEND_API_KEY", "test");

const { sendLowBalanceEmail, sendZeroBalanceEmail } = await import("./conversion-emails.js");
const usage = { totalCalls: 1, daysSinceSignup: 1, topCapabilities: [], totalSpentCents: 5 };
const to = "someone@customer.test";

it.each([
  ["low balance", (notice?: string) => sendLowBalanceEmail(to, 50, usage, null, notice)],
  ["empty wallet", (notice?: string) => sendZeroBalanceEmail(to, usage, notice)],
])("%s: says either that free calls are limited or when that starts, never both", async (_name, mail) => {
  await mail();
  await mail(NOTICE_TO_ACCOUNT);
  const [limited, notYet] = send.mock.calls.slice(-2).map(([sent]) => [sent.text, sent.html]);
  for (const body of limited) {
    expect(body).toMatch(/account's (monthly )?free calls/);
    expect(body).not.toContain("1 February 2027");
  }
  for (const body of notYet) {
    expect(body).toContain(NOTICE_TO_ACCOUNT);
    expect(body).not.toMatch(/account's (monthly )?free calls/);
  }
});
