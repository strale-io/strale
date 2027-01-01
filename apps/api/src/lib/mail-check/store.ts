/**
 * What the mail check remembers between runs (startup-migration block 0218).
 * Times, counts, cost, keyed hashes and the sealed sign-in. Nothing from a mail.
 * Only strings and numbers are bound: a Date in a raw query fails at run time.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import type { SpendStore } from "./spend.js";

/** A run that has not reported for this long was cut off; another may start. */
const CUT_OFF_AFTER = "15 minutes";

export interface RunResult { readThrough: string; drafts: number; decisions: number; skipped: number; summarySent: boolean }
/**
 * `unread`: Microsoft gave an error for this one mail. `drafting`: a draft was asked for, and it is not
 * certain that it was saved or that it goes to the right person.
 */
export type MarkedState = "drafting" | "drafted" | "unread";
export interface MessageState { state: string; reported: boolean }

export interface MailCheckStore extends SpendStore {
  noteOff(day: string): Promise<void>;
  doneOn(day: string): Promise<boolean>;
  /** Null when another run is under way. */
  begin(day: string): Promise<number | null>;
  beat(run: number): Promise<void>;
  finish(run: number, result: RunResult): Promise<void>;
  /** Returns how many runs have failed that day, this one included. */
  fail(run: number, day: string, code: string): Promise<number>;
  readThrough(): Promise<string | null>;
  lastSummaryAt(): Promise<string | null>;
  messages(keys: string[]): Promise<Map<string, MessageState>>;
  mark(key: string, state: MarkedState): Promise<void>;
  markReported(keys: string[]): Promise<void>;
  token(): Promise<string | null>;
  saveToken(sealed: string | null): Promise<void>;
  openLink(stateHash: string, expiresAt: string): Promise<void>;
  /** The one-time code, once it has arrived. Reading it removes it and closes the link. */
  takeCode(stateHash: string): Promise<string | null>;
  cleanUp(): Promise<void>;
}

type Rows<T> = Array<T>;
const run = async <T>(query: ReturnType<typeof sql>): Promise<Rows<T>> => (await getDb().execute(query)) as unknown as Rows<T>;
const iso = (at: string | Date | null | undefined): string | null => (at ? new Date(at).toISOString() : null);

export const databaseStore: MailCheckStore = {
  async noteOff(day) {
    const updated = await run(sql`
      UPDATE mail_check_runs SET started_at = now(), local_day = ${day}::date
       WHERE id = (SELECT max(id) FROM mail_check_runs) AND status = 'off' RETURNING id`);
    if (updated.length === 0) await run(sql`INSERT INTO mail_check_runs (local_day, status, finished_at) VALUES (${day}::date, 'off', now())`);
  },
  async doneOn(day) {
    return (await run(sql`SELECT 1 FROM mail_check_runs WHERE local_day = ${day}::date AND status = 'ok' LIMIT 1`)).length > 0;
  },
  async begin(day) {
    await run(sql`
      UPDATE mail_check_runs SET status = 'failed', error_code = 'cut_off', finished_at = now()
       WHERE status = 'running' AND beat_at < now() - ${CUT_OFF_AFTER}::interval`);
    const rows = await run<{ id: string }>(sql`
      INSERT INTO mail_check_runs (local_day, status) VALUES (${day}::date, 'running')
      ON CONFLICT (status) WHERE status = 'running' DO NOTHING RETURNING id::text AS id`);
    return rows[0] ? Number(rows[0].id) : null;
  },
  async beat(id) {
    await run(sql`UPDATE mail_check_runs SET beat_at = now() WHERE id = ${id}`);
  },
  async finish(id, r) {
    await run(sql`
      UPDATE mail_check_runs
         SET status = 'ok', finished_at = now(), read_through = ${r.readThrough}::timestamptz,
             drafts = ${r.drafts}, decisions = ${r.decisions}, skipped = ${r.skipped}, summary_sent = ${r.summarySent}
       WHERE id = ${id}`);
  },
  async fail(id, day, code) {
    await run(sql`UPDATE mail_check_runs SET status = 'failed', finished_at = now(), error_code = ${code} WHERE id = ${id}`);
    const rows = await run<{ n: string }>(sql`SELECT count(*)::text AS n FROM mail_check_runs WHERE local_day = ${day}::date AND status = 'failed'`);
    return Number(rows[0]?.n ?? 1);
  },
  async readThrough() {
    const rows = await run<{ at: string | null }>(sql`SELECT read_through AS at FROM mail_check_runs WHERE status = 'ok' ORDER BY id DESC LIMIT 1`);
    return iso(rows[0]?.at);
  },
  async lastSummaryAt() {
    const rows = await run<{ at: string | null }>(sql`SELECT max(finished_at) AS at FROM mail_check_runs WHERE summary_sent`);
    return iso(rows[0]?.at);
  },
  async messages(keys) {
    if (keys.length === 0) return new Map();
    const rows = await run<{ message_key: string; state: string; reported: boolean }>(sql`
      SELECT message_key, state, reported_at IS NOT NULL AS reported FROM mail_check_messages
       WHERE message_key IN (SELECT jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb))`);
    return new Map(rows.map((r) => [r.message_key, { state: r.state, reported: r.reported }]));
  },
  async mark(key, state) {
    await run(sql`
      INSERT INTO mail_check_messages (message_key, state) VALUES (${key}, ${state})
      ON CONFLICT (message_key) DO UPDATE SET state = EXCLUDED.state`);
  },
  async markReported(keys) {
    await run(sql`
      INSERT INTO mail_check_messages (message_key, state, reported_at)
      SELECT k, 'listed', now() FROM jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb) AS k
      ON CONFLICT (message_key) DO UPDATE SET reported_at = now()`);
  },
  async token() {
    return (await run<{ token_sealed: string | null }>(sql`SELECT token_sealed FROM mail_check_signin WHERE id = 1`))[0]?.token_sealed ?? null;
  },
  async saveToken(sealed) {
    await run(sql`
      INSERT INTO mail_check_signin (id, token_sealed, token_saved_at) VALUES (1, ${sealed}, now())
      ON CONFLICT (id) DO UPDATE SET token_sealed = EXCLUDED.token_sealed, token_saved_at = now()`);
  },
  async openLink(stateHash, expiresAt) {
    await run(sql`
      INSERT INTO mail_check_signin (id, state_hash, link_expires_at)
      VALUES (1, ${stateHash}, ${expiresAt}::timestamptz)
      ON CONFLICT (id) DO UPDATE SET state_hash = EXCLUDED.state_hash, link_expires_at = EXCLUDED.link_expires_at, code = NULL, code_at = NULL`);
  },
  async takeCode(stateHash) {
    const rows = await run<{ code: string }>(sql`
      WITH arrived AS (SELECT id, code FROM mail_check_signin WHERE id = 1 AND state_hash = ${stateHash} AND code IS NOT NULL FOR UPDATE)
      UPDATE mail_check_signin s SET code = NULL, code_at = NULL, state_hash = NULL, link_expires_at = NULL
        FROM arrived WHERE s.id = arrived.id RETURNING arrived.code AS code`);
    return rows[0]?.code ?? null;
  },
  async cleanUp() {
    // The Privacy page promises 90 days, so they count from the day we first saw the mail, not from its summary.
    await run(sql`DELETE FROM mail_check_messages WHERE first_seen_at < now() - interval '90 days'`);
    await run(sql`DELETE FROM mail_check_runs WHERE started_at < now() - interval '400 days' AND status <> 'running'`);
  },
  async take(month, amount, cap) {
    const rows = await run(sql`
      INSERT INTO mail_check_spend AS s (month, held_micro_eur, calls)
      SELECT ${month}, ${amount}::bigint, 1 WHERE ${amount}::bigint <= ${cap}::bigint
      ON CONFLICT (month) DO UPDATE SET held_micro_eur = s.held_micro_eur + EXCLUDED.held_micro_eur, calls = s.calls + 1, updated_at = now()
       WHERE s.held_micro_eur + s.spent_micro_eur + EXCLUDED.held_micro_eur <= ${cap}::bigint
      RETURNING month`);
    return rows.length > 0;
  },
  async settle(month, taken, cost) {
    await run(sql`
      UPDATE mail_check_spend SET held_micro_eur = held_micro_eur - ${taken}::bigint, spent_micro_eur = spent_micro_eur + ${cost}::bigint, updated_at = now()
       WHERE month = ${month}`);
  },
};

/** For the public return page: keeps a code only for the open, unused link it belongs to. */
export async function keepSignInCode(stateHash: string, code: string): Promise<boolean> {
  const rows = await run(sql`
    UPDATE mail_check_signin SET code = ${code}, code_at = now()
     WHERE id = 1 AND state_hash = ${stateHash} AND link_expires_at > now() AND code IS NULL RETURNING id`);
  return rows.length > 0;
}

/** For the watcher: hours since the check last finished, or since it was switched on. Null when it is off or was never started. */
export async function hoursWithoutSuccess(): Promise<{ hours: number; lastCode: string | null } | null> {
  const rows = await run<{ status: string; hours: string; last_code: string | null }>(sql`
    SELECT (SELECT status FROM mail_check_runs ORDER BY id DESC LIMIT 1) AS status,
           (SELECT error_code FROM mail_check_runs WHERE error_code IS NOT NULL ORDER BY id DESC LIMIT 1) AS last_code,
           extract(epoch FROM now() - GREATEST(
             (SELECT max(finished_at) FROM mail_check_runs WHERE status = 'ok'),
             (SELECT min(started_at) FROM mail_check_runs
               WHERE id > COALESCE((SELECT max(id) FROM mail_check_runs WHERE status = 'off'), 0))))::text AS hours`);
  const row = rows[0];
  if (!row?.status || row.status === "off" || row.hours === null) return null;
  return { hours: Math.floor(Number(row.hours) / 3600), lastCode: row.last_code };
}
