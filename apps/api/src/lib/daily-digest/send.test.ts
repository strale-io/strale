/**
 * Audit 2026-12-20: with no RESEND_API_KEY the digest returned quietly and
 * the job exited 0, so an unsent digest looked like a successful run.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../log.js", () => ({ log: { info: vi.fn() }, logWarn: vi.fn() }));

const saved = process.env.RESEND_API_KEY;
afterEach(() => {
  if (saved === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = saved;
});

describe("sendDigestEmail", () => {
  it("fails when no email key is configured", async () => {
    delete process.env.RESEND_API_KEY;
    const { sendDigestEmail } = await import("./send.js");
    await expect(sendDigestEmail("<p>x</p>", new Date("2026-12-20T08:00:00Z"))).rejects.toThrow(/not sent/);
  });
});
