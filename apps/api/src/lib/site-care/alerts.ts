/**
 * Sends the alerts checks.ts has put in the queue, by email, and only to the
 * address of the account the site belongs to.
 *
 * Everything waiting for one account goes out as one email: the rows get a
 * shared batch id, which a retry keeps. It is also the idempotency key at the
 * mail provider, so a send whose answer was lost is not delivered twice. A
 * claim is a lease: if the process dies mid-send, the batch comes due again.
 */
import { sql, type SQL } from "drizzle-orm";
import { Resend } from "resend";
import { getDb } from "../../db/index.js";
import { RETRY_DELAYS_SECONDS } from "../jobs/callbacks.js";
import { log, logWarn } from "../log.js";
import { planInternalAccountIds, plansMode } from "../plans/config.js";
import { composeMail, type AlertKind } from "./mail.js";

type Db = ReturnType<typeof getDb>;
export type SendMail = (mail: { to: string; subject: string; text: string; key: string }) => Promise<void>;

const FROM = "Strale <alerts@strale.io>";
const REPLY_TO = "petter@strale.io";
const LEASE_SECONDS = 300;
const SEND_BUDGET_MS = 10_000;
const SEND_TIMEOUT_MS = 10_000;
const MAX_IN_ONE_MAIL = 100;
/** News older than this would read as something that just happened. */
const MAX_AGE = sql`interval '1 day'`;
/** Addresses nobody reads: test and system accounts. */
const UNREAD = ["@strale.internal", "@example.com"];

const rows = <T>(result: unknown) => result as T[];

let resend: Resend | null = null;
const sendWithResend: SendMail = async ({ to, subject, text, key }) => {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not set");
  resend ??= new Resend(apiKey);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("the mail provider did not answer in time")), SEND_TIMEOUT_MS); });
  try {
    const { error } = await Promise.race([resend.emails.send({ from: FROM, to, subject, text, replyTo: REPLY_TO }, { idempotencyKey: key }), late]);
    if (error) throw new Error(error.message);
  } finally {
    clearTimeout(timer);
  }
};

/** Alerts go out only to the accounts the launch switch is open to. */
function scope(userId: SQL): SQL {
  const mode = plansMode();
  if (mode === "on") return sql``;
  const ids = planInternalAccountIds();
  return ids.length ? sql`AND ${userId} IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`AND false`;
}

export async function sendCareAlerts(db: Db, send: SendMail = sendWithResend): Promise<void> {
  const expired = rows<{ id: string }>(await db.execute(sql`
    UPDATE care_alerts SET state = 'expired'
     WHERE state = 'pending' AND next_attempt_at <= now() AND created_at < now() - ${MAX_AGE} RETURNING id`));
  if (expired.length) logWarn("care-alerts-expired", "site-care alerts dropped unsent: too old", { count: expired.length });

  const started = Date.now();
  while (Date.now() - started < SEND_BUDGET_MS) {
    const batch = await claimBatch(db);
    if (!batch) return;
    const [first] = batch;
    let error: string | null = null;
    if (!UNREAD.some((end) => first!.email.toLowerCase().endsWith(end))) {
      const mail = composeMail(batch.map((a) => ({
        kind: a.kind, site: a.name || new URL(a.url).host, reason: a.detail.reason, since: a.detail.since, until: a.detail.until, validTo: a.detail.valid_to,
      })));
      try {
        await send({ to: first!.email, ...mail, key: `care-${first!.batch_id}` });
      } catch (err) {
        error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      }
    }
    // Guarded on the attempt, so a sender whose lease ran out does not overwrite a newer one.
    const mine = sql`batch_id = ${first!.batch_id}::uuid AND state = 'pending' AND attempts = ${first!.attempts}`;
    if (error === null) {
      await db.execute(sql`UPDATE care_alerts SET state = 'sent', sent_at = now(), last_error = NULL WHERE ${mine}`);
      log.info({ label: "care-alert-sent", user_id: first!.user_id, alerts: batch.length }, "care-alert-sent");
    } else {
      const delay = RETRY_DELAYS_SECONDS[Math.min(first!.attempts, RETRY_DELAYS_SECONDS.length) - 1]!;
      await db.execute(sql`UPDATE care_alerts SET last_error = ${error}, next_attempt_at = now() + make_interval(secs => ${delay}) WHERE ${mine}`);
      logWarn("care-alert-not-sent", "a site-care email was not accepted; it is tried again", { user_id: first!.user_id, attempts: first!.attempts, error });
    }
  }
}

interface ClaimedAlert {
  batch_id: string; user_id: string; attempts: number; kind: AlertKind;
  detail: { reason?: string; since?: string; until?: string; valid_to?: string };
  email: string; url: string; name: string | null;
}

/** One account's waiting alerts. The account's lock keeps two senders from splitting them. */
async function claimBatch(db: Db): Promise<ClaimedAlert[] | null> {
  return db.transaction(async (tx) => {
    const [due] = rows<{ user_id: string; batch_id: string | null }>(await tx.execute(sql`
      SELECT a.user_id, a.batch_id FROM care_alerts a
       WHERE a.state = 'pending' AND a.next_attempt_at <= now() ${scope(sql`a.user_id`)}
         AND pg_try_advisory_xact_lock(hashtext('care-mail:' || a.user_id::text))
       ORDER BY a.next_attempt_at LIMIT 1`));
    if (!due) return null;
    const which = due.batch_id
      ? sql`batch_id = ${due.batch_id}::uuid`
      : sql`id IN (SELECT id FROM care_alerts WHERE user_id = ${due.user_id}::uuid AND state = 'pending' AND batch_id IS NULL
                    ORDER BY created_at, id LIMIT ${MAX_IN_ONE_MAIL})`;
    const claimed = rows<ClaimedAlert>(await tx.execute(sql`
      WITH batch AS (SELECT COALESCE(${due.batch_id}::uuid, gen_random_uuid()) AS id), taken AS (
        UPDATE care_alerts a SET batch_id = (SELECT id FROM batch), attempts = a.attempts + 1,
               next_attempt_at = now() + make_interval(secs => ${LEASE_SECONDS})
         WHERE ${which} AND a.state = 'pending' AND a.next_attempt_at <= now()
        RETURNING a.*
      )
      SELECT t.batch_id, t.user_id, t.attempts, t.kind, t.detail, u.email, s.url, s.name
        FROM taken t JOIN users u ON u.id = t.user_id JOIN care_sites s ON s.id = t.site_id
       ORDER BY t.created_at, t.id`));
    return claimed.length ? claimed : null;
  });
}
