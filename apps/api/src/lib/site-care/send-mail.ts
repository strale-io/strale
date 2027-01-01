/** How site care sends an email: the alerts and the code that confirms an address. */
import { createHash } from "node:crypto";
import { Resend } from "resend";

export type SendMail = (mail: { to: string; subject: string; text: string; key: string }) => Promise<void>;

const FROM = "Strale <alerts@strale.io>";
const REPLY_TO = "petter@strale.io";
const SEND_TIMEOUT_MS = 10_000;
/** Addresses nobody reads: test and system accounts. */
const UNREAD = ["@strale.internal", "@example.com"];

let resend: Resend | null = null;

/**
 * Sends, or throws. The key makes a repeat of the same mail arrive once, for 24
 * hours. Resend refuses a key it has seen with other words, and does not say
 * whether that earlier mail went out, so the words are part of the key: a mail
 * that changed between two tries can arrive twice and is never lost.
 * https://resend.com/docs/dashboard/emails/idempotency-keys
 */
export const sendWithResend: SendMail = async ({ to, subject, text, key }) => {
  if (UNREAD.some((end) => to.toLowerCase().endsWith(end))) return;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not set");
  resend ??= new Resend(apiKey);
  const words = createHash("sha256").update(JSON.stringify([to, subject, text])).digest("hex").slice(0, 16);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("the mail provider did not answer in time")), SEND_TIMEOUT_MS); });
  try {
    const { error } = await Promise.race([resend.emails.send({ from: FROM, to, subject, text, replyTo: REPLY_TO }, { idempotencyKey: `${key}-${words}` }), late]);
    if (error) throw new Error(error.message);
  } finally {
    clearTimeout(timer);
  }
};
