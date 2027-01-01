/**
 * Sends the alerts checks.ts has put in the queue, by email, and only to the
 * address of the account the site belongs to, once its owner has confirmed it
 * (confirm-email.ts).
 *
 * Everything waiting for one account goes out as one email: the rows get a
 * shared batch id, which a retry keeps. It is also the idempotency key at the
 * mail provider, so a send whose answer was lost is not delivered twice. A
 * claim is a lease: if the process dies mid-send, the batch comes due again.
 *
 * News goes out in the order it happened: while an account has a batch that is
 * not sent yet, its later alerts wait, so "is up again" never comes before the
 * "is down" it answers.
 */
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { log, logWarn } from "../log.js";
import { planInternalAccountIds, plansMode } from "../plans/config.js";
import { composeMail, type AlertKind } from "./mail.js";
import { sendWithResend, type SendMail } from "./send-mail.js";

type Db = ReturnType<typeof getDb>;

const LEASE_SECONDS = 300;
const SEND_BUDGET_MS = 10_000;
const MAX_IN_ONE_MAIL = 100;
/**
 * Mails to one account in a day (UTC). Counted on the account, so removing a
 * website and adding it again does not start over. What comes after waits for
 * the next day and goes out together. The day's last mail says so, and so does
 * every answer of /v1/sites.
 */
export const MAX_MAILS_A_DAY = 30;
/** Later news waits behind a failed mail, so the last delay is short and repeats. */
const RETRY_DELAYS_SECONDS = [30, 120, 600];
/** News older than this would read as something that just happened. */
const MAX_AGE = sql`interval '1 day'`;
const TODAY = sql`(now() AT TIME ZONE 'UTC')::date`;

const rows = <T>(result: unknown) => result as T[];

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
    const mail = composeMail(batch.map((a) => ({
      kind: a.kind, site: a.name || new URL(a.url).host, reason: a.detail.reason, since: a.detail.since, until: a.detail.until, validTo: a.detail.valid_to,
    })), { lastToday: first!.last_today });
    try {
      await send({ to: first!.email, ...mail, key: `care-${first!.batch_id}` });
    } catch (err) {
      error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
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
  /** This mail is the last the account gets today. */
  last_today: boolean;
}

/** The account has had all its mails of today. */
export async function dayIsFull(db: Db, userId: string): Promise<boolean> {
  return rows(await db.execute(sql`
    SELECT 1 FROM care_accounts WHERE user_id = ${userId}::uuid AND mail_day = ${TODAY} AND mails_today >= ${MAX_MAILS_A_DAY}::int`)).length > 0;
}

/** Nothing of this account is on its way or waiting for another try. */
const nothingEarlier = (userId: SQL) => sql`NOT EXISTS (
  SELECT 1 FROM care_alerts e WHERE e.user_id = ${userId} AND e.state = 'pending' AND e.batch_id IS NOT NULL)`;

/** One account's waiting alerts. The account's lock keeps two senders from splitting them. */
async function claimBatch(db: Db): Promise<ClaimedAlert[] | null> {
  return db.transaction(async (tx) => {
    const [due] = rows<{ user_id: string; batch_id: string | null }>(await tx.execute(sql`
      SELECT a.user_id, a.batch_id FROM care_alerts a JOIN care_accounts c ON c.user_id = a.user_id
       WHERE a.state = 'pending' AND a.next_attempt_at <= now() AND c.email_confirmed_at IS NOT NULL ${scope(sql`a.user_id`)}
         AND (a.batch_id IS NOT NULL OR (
               (c.mail_day IS DISTINCT FROM ${TODAY} OR c.mails_today < ${MAX_MAILS_A_DAY}::int) AND ${nothingEarlier(sql`a.user_id`)}))
         AND pg_try_advisory_xact_lock(hashtext('care-mail:' || a.user_id::text))
       ORDER BY a.next_attempt_at LIMIT 1`));
    if (!due) return null;
    // Asked again under the lock: another sender may have taken a batch since.
    const which = due.batch_id
      ? sql`batch_id = ${due.batch_id}::uuid`
      : sql`id IN (SELECT id FROM care_alerts WHERE user_id = ${due.user_id}::uuid AND state = 'pending' AND batch_id IS NULL
                      AND ${nothingEarlier(sql`${due.user_id}::uuid`)}
                    ORDER BY created_at, id LIMIT ${MAX_IN_ONE_MAIL})`;
    if (!due.batch_id) {
      await tx.execute(sql`
        UPDATE care_accounts SET mail_day = ${TODAY}, mails_today = 1 + CASE WHEN mail_day = ${TODAY} THEN mails_today ELSE 0 END
         WHERE user_id = ${due.user_id}::uuid`);
    }
    const claimed = rows<ClaimedAlert>(await tx.execute(sql`
      WITH batch AS (SELECT COALESCE(${due.batch_id}::uuid, gen_random_uuid()) AS id), taken AS (
        UPDATE care_alerts a SET batch_id = (SELECT id FROM batch), attempts = a.attempts + 1,
               next_attempt_at = now() + make_interval(secs => ${LEASE_SECONDS})
         WHERE ${which} AND a.state = 'pending' AND a.next_attempt_at <= now()
        RETURNING a.*
      )
      SELECT t.batch_id, t.user_id, t.attempts, t.kind, t.detail, u.email, s.url, s.name,
             EXISTS (SELECT 1 FROM care_accounts c WHERE c.user_id = t.user_id AND c.mail_day = ${TODAY} AND c.mails_today >= ${MAX_MAILS_A_DAY}::int) AS last_today
        FROM taken t JOIN users u ON u.id = t.user_id JOIN care_sites s ON s.id = t.site_id
       ORDER BY t.created_at, t.id`));
    return claimed.length ? claimed : null;
  });
}
