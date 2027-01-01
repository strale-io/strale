/**
 * Whether the account's email address is its owner's, which has to be shown
 * before any alert goes there. Nothing proves an address at sign-up, and an
 * alert carries a name the customer chose: without this step an account could
 * send its own words to a stranger.
 *
 * A code goes to the address and comes back with the account's key. The code
 * is made, stored (as a hash) and timed like the one for a lost API key
 * (lib/key-recovery.ts), but it is not that code: that one replaces the key.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { generateRecoveryToken, hashRecoveryToken } from "../key-recovery.js";
import { logWarn } from "../log.js";
import { sendWithResend, type SendMail } from "./send-mail.js";

type Db = ReturnType<typeof getDb>;

export const CODE_MINUTES = 30;
export const CODES_A_DAY = 3;
const TODAY = sql`(now() AT TIME ZONE 'UTC')::date`;

export async function emailConfirmed(db: Db, userId: string): Promise<boolean> {
  const found = (await db.execute(sql`
    SELECT 1 FROM care_accounts WHERE user_id = ${userId}::uuid AND email_confirmed_at IS NOT NULL`)) as unknown as unknown[];
  return found.length > 0;
}

export type CodeRequest = "sent" | "already_confirmed" | "too_many" | "not_sent";

export async function sendCode(db: Db, user: { id: string; email: string }, send: SendMail = sendWithResend): Promise<CodeRequest> {
  if (await emailConfirmed(db, user.id)) return "already_confirmed";
  const code = generateRecoveryToken();
  const hash = hashRecoveryToken(code);
  // Counted before it is sent, so requests at the same moment cannot pass the limit together.
  const counted = (await db.execute(sql`
    INSERT INTO care_accounts AS c (user_id, code_hash, code_expires_at, code_day, codes_today)
    VALUES (${user.id}::uuid, ${hash}, now() + make_interval(mins => ${CODE_MINUTES}::int), ${TODAY}, 1)
    ON CONFLICT (user_id) DO UPDATE SET
      code_hash = excluded.code_hash, code_expires_at = excluded.code_expires_at, code_day = ${TODAY},
      codes_today = 1 + CASE WHEN c.code_day = ${TODAY} THEN c.codes_today ELSE 0 END
     WHERE c.email_confirmed_at IS NULL AND (c.code_day IS DISTINCT FROM ${TODAY} OR c.codes_today < ${CODES_A_DAY}::int)
    RETURNING 1`)) as unknown as unknown[];
  if (!counted.length) return "too_many";
  try {
    await send({ to: user.email, ...codeMail(code), key: `care-code-${hash}` });
    return "sent";
  } catch (err) {
    // A mail that did not go out does not use up one of the day's codes.
    await db.execute(sql`
      UPDATE care_accounts SET codes_today = GREATEST(codes_today - 1, 0) WHERE user_id = ${user.id}::uuid AND code_hash = ${hash}`);
    logWarn("care-code-not-sent", "the code to confirm an email address was not accepted", { user_id: user.id, error: err instanceof Error ? err.message.slice(0, 300) : String(err) });
    return "not_sent";
  }
}

/** True when the code is the last one sent and still valid. It works once. */
export async function confirmCode(db: Db, userId: string, code: string): Promise<boolean> {
  const confirmed = (await db.execute(sql`
    UPDATE care_accounts SET email_confirmed_at = now(), code_hash = NULL, code_expires_at = NULL
     WHERE user_id = ${userId}::uuid AND code_hash = ${hashRecoveryToken(code.trim())} AND code_expires_at > now()
    RETURNING 1`)) as unknown as unknown[];
  return confirmed.length > 0;
}

/** Fixed words: this mail can reach somebody who never asked for it. */
export function codeMail(code: string): { subject: string; text: string } {
  return {
    subject: "Confirm your email address for website alerts",
    text: `A Strale account with this email address asked for website alerts.

Your code, valid for ${CODE_MINUTES} minutes:

${code}

Give it to the agent that asked for it, or send it yourself with the account's API key:
POST https://api.strale.io/v1/sites/email/confirm {"code": "..."}

If this was not you, ignore this email. Without the code no alert is sent to this address.
`,
  };
}
