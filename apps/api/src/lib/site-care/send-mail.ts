/** How site care sends an email: the alerts and the code that confirms an address. */
import { Resend } from "resend";

export type SendMail = (mail: { to: string; subject: string; text: string; key: string }) => Promise<void>;

const FROM = "Strale <alerts@strale.io>";
const REPLY_TO = "petter@strale.io";
const SEND_TIMEOUT_MS = 10_000;
/** Addresses nobody reads: test and system accounts. */
const UNREAD = ["@strale.internal", "@example.com"];

let resend: Resend | null = null;

/** Sends, or throws. The key makes a repeat of the same mail arrive once. */
export const sendWithResend: SendMail = async ({ to, subject, text, key }) => {
  if (UNREAD.some((end) => to.toLowerCase().endsWith(end))) return;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not set");
  resend ??= new Resend(apiKey);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("the mail provider did not answer in time")), SEND_TIMEOUT_MS); });
  try {
    const { error } = await Promise.race([resend.emails.send({ from: FROM, to, subject, text, replyTo: REPLY_TO }, { idempotencyKey: key }), late]);
    // "invalid_idempotent_request": an earlier try with this key went out and only its answer was lost.
    if (error && error.name !== "invalid_idempotent_request") throw new Error(error.message);
  } finally {
    clearTimeout(timer);
  }
};
