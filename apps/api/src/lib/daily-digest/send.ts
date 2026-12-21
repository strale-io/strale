import { log, logWarn } from "../log.js";

export async function sendDigestEmail(html: string, date: Date): Promise<void> {
  const resendKey = process.env.RESEND_API_KEY;
  if (!resendKey) {
    // Throw, so the digest job exits non-zero: returning made an unsent
    // digest look like a successful run (audit 2026-12-20).
    logWarn("digest-no-resend-key", "RESEND_API_KEY not set; the digest was not sent");
    throw new Error("RESEND_API_KEY not set; the daily digest was not sent");
  }

  const dateStr = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);

  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(20_000),
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "Strale Digest <petter@strale.io>",
      to: ["petter@strale.io"],
      subject: `Strale Daily Digest - ${dateStr}`,
      html,
    }),
  });

  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Resend API error ${resp.status}: ${body}`);
  }

  const result = await resp.json();
  log.info(
    { label: "digest-email-sent", message_id: (result as Record<string, unknown>).id },
    "digest-email-sent",
  );
}
