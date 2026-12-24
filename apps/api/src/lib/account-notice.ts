/**
 * One notice, by email, to everyone who had an account before a cut-off date:
 * the change to free calls. Started only by
 * .github/workflows/account-notice.yml through routes/internal-account-notice.ts.
 * Steps for Petter: docs/operations/account-notice.md.
 *
 * What keeps it from going wrong:
 * - The text comes from the caller. None is in this repository.
 * - A real run needs a code that only the test email contains. The code covers
 *   the text, the cut-off date and the number of accounts, so a change in any
 *   of them refuses. The number itself never leaves the server except in
 *   Petter's mailbox and the server log: GitHub's logs are public.
 * - One message per account. The row is claimed BEFORE the send, and the send
 *   carries an idempotency key. After a crash in between, the row says "tried,
 *   answer unknown". It is tried again only while Resend still remembers the
 *   key (24 hours) and only with the same text; Resend then answers with the
 *   first message instead of sending another. Later it is left for a person.
 * - It stops at the first quota error, after three failures in a row, before a
 *   restart, and while there is still room for welcome and recovery emails.
 *
 * Production writes: only `account_notices`, through the API's own connection.
 * It adds no purpose to lib/production-authority.ts, because no session may
 * start it: the authority is Petter's approval of that one workflow run.
 */
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { Resend } from "resend";
import { internalAccountEmailExclusionSql } from "./internal-accounts.js";
import { log, logError } from "./log.js";
import { isShuttingDown } from "./shutdown.js";

/** Fixed, so that a corrected text still skips everyone who already has the notice. */
export const NOTICE = "free-calls-limit-2027";
/** The only address a test, a summary or a result can go to. */
export const PETTER = "petter@strale.io";
const FROM = "Petter at Strale <petter@strale.io>";

export const PACE_MS = 1000;
const MAX_FAILURES_IN_A_ROW = 3;
const RATE_LIMIT_PAUSE_MS = 5000;
const SEND_TIMEOUT_MS = 30_000;
/** Resend keeps a key for 24 hours; one hour of margin. */
const KEY_VALID_MS = 23 * 3_600_000;

/** Resend's free plan. Only that plan answers with a daily count. */
const FREE_PLAN = { daily: 100, monthly: 3000 };
/** Left for welcome, recovery and alert emails. Resend drops what is over the quota; it does not queue it. */
export const RESERVE = { daily: 30, monthly: 300 };

export interface NoticeText { subject: string; body: string; sha256: string }
export interface Message { to: string; subject: string; text: string }
export interface MailAnswer {
  id?: string;
  error?: { name: string; status: number | null };
  headers?: Record<string, string> | null;
}
export interface Deps {
  db: { execute: (q: SQL) => Promise<unknown> };
  mail: (message: Message, idempotencyKey: string) => Promise<MailAnswer>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  stopping: () => boolean;
}

async function resendMail(message: Message, idempotencyKey: string): Promise<MailAnswer> {
  const send = new Resend(process.env.RESEND_API_KEY).emails
    .send({ from: FROM, replyTo: PETTER, ...message }, { idempotencyKey })
    .then((r): MailAnswer => ({
      id: r.data?.id,
      ...(r.error ? { error: { name: r.error.name, status: r.error.statusCode ?? null } } : {}),
      headers: r.headers,
    }));
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<MailAnswer>((resolve) => {
    timer = setTimeout(() => resolve({ error: { name: "timeout", status: null } }), SEND_TIMEOUT_MS);
  });
  return Promise.race([send, timeout]).finally(() => clearTimeout(timer));
}

export const liveDeps = (db: Deps["db"]): Deps => ({
  db,
  mail: resendMail,
  now: Date.now,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  stopping: isShuttingDown,
});

/** "Subject: …", an empty line, then the message. Null when it is not that, or still has a placeholder. */
export function parseText(raw: unknown): NoticeText | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\r\n?/g, "\n").trim();
  const m = /^Subject: (\S[^\n]{0,199})\n[ \t]*\n(\S[\s\S]*)$/.exec(text);
  if (!m || text.length > 20_000 || /[[\]{}]|\bTODO\b|\bTBD\b/.test(text)) return null;
  return { subject: m[1]!.trim(), body: m[2]!, sha256: createHash("sha256").update(text).digest("hex") };
}

/** The date means midnight UTC, as LIMIT_LIVE_AT for the notice period does. */
export function parseCutoff(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^20\d\d-\d\d-\d\d$/.test(raw)) return null;
  const iso = `${raw}T00:00:00.000Z`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) || new Date(ms).toISOString() !== iso ? null : iso;
}

/**
 * Two halves, so a refusal can say which part changed. Keyed with a server
 * secret: the code is typed into a public form, and a plain hash of a small
 * number can be guessed.
 */
export function confirmationCode(secret: string, cutoff: string, textSha: string, accounts: number): string {
  const part = (s: string) =>
    createHmac("sha256", secret).update(`account-notice|${NOTICE}|${cutoff}|${textSha}|${s}`).digest("hex").slice(0, 8);
  return `${part("text")}-${part(`accounts=${accounts}`)}`;
}

export type CodeProblem = "code_missing" | "text_or_date_changed" | "accounts_changed";
export function checkCode(given: unknown, expected: string): CodeProblem | null {
  const code = typeof given === "string" ? given.trim().toLowerCase() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{8}$/.test(code)) return "code_missing";
  const same = (from: number, to: number) => timingSafeEqual(Buffer.from(code.slice(from, to)), Buffer.from(expected.slice(from, to)));
  if (!same(0, 8)) return "text_or_date_changed";
  return same(9, 17) ? null : "accounts_changed";
}

const eligible = (cutoff: string) => sql`(users.created_at < ${cutoff}::timestamptz
  AND users.deleted_at IS NULL AND users.email NOT LIKE '%@deleted.local'
  AND NOT (${internalAccountEmailExclusionSql()}))`;
const at = (ms: number) => sql`${new Date(ms).toISOString()}::timestamptz`;

export interface Figures {
  /** Every account the notice is for, sent or not. The number the code covers. */
  accounts: number;
  sent: number;
  /** Tried, answer unknown, and too late or changed to try again safely. */
  unresolved: number;
  left: number;
}

export async function figures(deps: Pick<Deps, "db" | "now">, cutoff: string, textSha: string): Promise<Figures> {
  const [r] = (await deps.db.execute(sql`
    SELECT count(*)::int AS accounts,
           count(n.sent_at)::int AS sent,
           count(*) FILTER (WHERE n.user_id IS NOT NULL AND n.sent_at IS NULL AND n.refusal IS NULL
             AND NOT (n.attempted_at > ${at(deps.now() - KEY_VALID_MS)} AND n.text_sha256 = ${textSha}))::int AS unresolved
      FROM users LEFT JOIN account_notices n ON n.user_id = users.id AND n.notice = ${NOTICE}
     WHERE ${eligible(cutoff)}`)) as Array<{ accounts: number; sent: number; unresolved: number }>;
  const f = { accounts: Number(r!.accounts), sent: Number(r!.sent), unresolved: Number(r!.unresolved) };
  return { ...f, left: f.accounts - f.sent - f.unresolved };
}

/**
 * Takes the account for this run, or null when it must not be written to.
 * The key holds the time of the first try whose answer is unknown, so a retry
 * of that one reuses it. After a clear refusal the time, and so the key, is new:
 * Resend may answer an old key with the old refusal.
 */
async function claim(deps: Deps, cutoff: string, textSha: string, userId: string): Promise<{ to: string; key: string } | null> {
  const rows = (await deps.db.execute(sql`
    WITH claimed AS (
      INSERT INTO account_notices (notice, user_id, text_sha256, attempted_at)
      SELECT ${NOTICE}, users.id, ${textSha}, ${at(deps.now())} FROM users
       WHERE users.id = ${userId}::uuid AND ${eligible(cutoff)}
      ON CONFLICT (notice, user_id) DO UPDATE SET
        text_sha256 = excluded.text_sha256,
        attempted_at = CASE WHEN account_notices.refusal IS NOT NULL THEN excluded.attempted_at ELSE account_notices.attempted_at END,
        refusal = NULL
      WHERE account_notices.sent_at IS NULL AND (
        account_notices.refusal IS NOT NULL
        OR (account_notices.attempted_at > ${at(deps.now() - KEY_VALID_MS)} AND account_notices.text_sha256 = excluded.text_sha256))
      RETURNING user_id, attempted_at)
    SELECT users.email, floor(extract(epoch FROM claimed.attempted_at) * 1000)::bigint::text AS tried
      FROM users JOIN claimed ON claimed.user_id = users.id`)) as Array<{ email: string; tried: string }>;
  return rows[0] ? { to: rows[0].email, key: `${NOTICE}:${userId}:${rows[0].tried}` } : null;
}

function used(answer: MailAnswer, header: string): number | null {
  const n = Number.parseInt(answer.headers?.[header] ?? "", 10);
  return Number.isInteger(n) ? n : null;
}
const usedToday = (a: MailAnswer) => used(a, "x-resend-daily-quota");

/** Null when the plan has no daily limit, or there is room. */
function roomGone(answer: MailAnswer): "daily_room" | "monthly_room" | null {
  const today = usedToday(answer);
  if (today === null) return null;
  if (today >= FREE_PLAN.daily - RESERVE.daily) return "daily_room";
  return (used(answer, "x-resend-monthly-quota") ?? 0) >= FREE_PLAN.monthly - RESERVE.monthly ? "monthly_room" : null;
}

const took = (a: MailAnswer) => Boolean(a.id) && !a.error;
const isQuota = (a: MailAnswer) => a.error?.name === "daily_quota_exceeded" || a.error?.name === "monthly_quota_exceeded";
/** Resend said no. 409 is about the idempotency key: an earlier try may have gone out. */
const isRefusal = (a: MailAnswer) => {
  const s = a.error?.status;
  return typeof s === "number" && s >= 400 && s < 500 && s !== 408 && s !== 409;
};

export type Ending = "done" | "daily_room" | "monthly_room" | "quota" | "failures" | "restart" | "error";
export interface RunResult { ending: Ending; sentNow: number; refusedNow: number; unknownNow: number }

async function sendToAll(deps: Deps, cutoff: string, text: NoticeText, first: MailAnswer): Promise<RunResult> {
  const result: RunResult = { ending: "done", sentNow: 0, refusedNow: 0, unknownNow: 0 };
  const end = (ending: Ending) => ({ ...result, ending });
  try {
    const people = (await deps.db.execute(sql`
      SELECT users.id FROM users LEFT JOIN account_notices n ON n.user_id = users.id AND n.notice = ${NOTICE}
       WHERE ${eligible(cutoff)} AND n.sent_at IS NULL ORDER BY users.created_at, users.id`)) as Array<{ id: string }>;
    let last = first;
    let failures = 0;
    for (const { id } of people) {
      if (deps.stopping()) return end("restart");
      const full = roomGone(last);
      if (full) return end(full);
      const startedAt = deps.now();
      const claimed = await claim(deps, cutoff, text.sha256, id);
      if (!claimed) continue;
      const mine = sql`notice = ${NOTICE} AND user_id = ${id}::uuid`;
      last = await deps.mail({ to: claimed.to, subject: text.subject, text: text.body }, claimed.key);
      if (took(last)) {
        await deps.db.execute(sql`UPDATE account_notices SET sent_at = ${at(deps.now())}, provider_message_id = ${last.id!} WHERE ${mine}`);
        result.sentNow++;
        failures = 0;
      } else {
        failures++;
        log.warn({ label: "account-notice-not-sent", error: last.error?.name ?? "no_id", status: last.error?.status ?? null }, "account-notice-not-sent");
        if (isRefusal(last)) {
          result.refusedNow++;
          await deps.db.execute(sql`UPDATE account_notices SET refusal = ${last.error!.name.slice(0, 64)} WHERE ${mine}`);
        } else result.unknownNow++;
        if (isQuota(last)) return end("quota");
        if (failures >= MAX_FAILURES_IN_A_ROW) return end("failures");
        if (last.error?.name === "rate_limit_exceeded") await deps.sleep(RATE_LIMIT_PAUSE_MS);
      }
      await deps.sleep(Math.max(0, PACE_MS - (deps.now() - startedAt)));
    }
    return result;
  } catch (err) {
    logError("account-notice-run-failed", err);
    return end("error");
  }
}

const minutes = (n: number) => Math.max(1, Math.ceil((n * PACE_MS) / 60_000));

const figureLines = (f: Figures) => [
  `Accounts the email is for: ${f.accounts}`,
  `Already sent: ${f.sent}`,
  `Still to send: ${f.left}`,
  ...(f.unresolved ? [`Unclear, not sent again automatically: ${f.unresolved}. A session can compare them with Resend's list of sent emails.`] : []),
];

function planLines(answer: MailAnswer, left: number): string[] {
  const today = usedToday(answer);
  if (today === null) return ["Resend reports no daily count, which means a paid plan without a daily limit."];
  const room = Math.max(0, FREE_PLAN.daily - RESERVE.daily - today);
  return [
    `Resend has counted ${today} of ${FREE_PLAN.daily} emails today (free plan). ${RESERVE.daily} are kept for welcome and recovery emails, so about ${room} can go out today.`,
    ...(left > room ? ["That is not enough for everyone. The sending stops when the room is used. Start it again after 01:00 Swedish time the next day, with the same code."] : []),
  ];
}

async function tellPetter(deps: Deps, subject: string, lines: string[]): Promise<MailAnswer> {
  const answer = await deps.mail({ to: PETTER, subject, text: lines.join("\n") }, `account-notice-to-petter:${randomUUID()}`);
  if (!took(answer)) logError("account-notice-to-petter-failed", new Error(answer.error?.name ?? "no id"));
  return answer;
}

/** The exact email, then the figures and the code, both to Petter. Writes to nobody else. */
export async function sendTest(deps: Deps, secret: string, cutoff: string, text: NoticeText): Promise<boolean> {
  const f = await figures(deps, cutoff, text.sha256);
  const copy = await deps.mail({ to: PETTER, subject: text.subject, text: text.body }, `account-notice-test:${randomUUID()}`);
  if (!took(copy)) {
    logError("account-notice-test-failed", new Error(copy.error?.name ?? "no id"));
    return false;
  }
  return took(await tellPetter(deps, "Before you send: figures and code for the account notice", [
    "The email just before this one is exactly what each account holder would get. This test sent nothing to them.",
    "",
    ...figureLines(f),
    `Accounts created before: ${cutoff.slice(0, 10)} (midnight UTC)`,
    ...(Date.parse(cutoff) > deps.now() ? ["That date is still ahead. Anyone who signs up before it is not in the figures yet, and the code stops working when they do."] : []),
    `Time to send: about ${minutes(f.left)} min`,
    ...planLines(copy, f.left),
    "",
    `Code: ${confirmationCode(secret, cutoff, text.sha256, f.accounts)}`,
    "",
    "To send it, run the workflow Account notice again, choose send, and enter the same date and this code. If you do not want to send it, do nothing.",
    `Fingerprint of the text (SHA-256): ${text.sha256}`,
  ]));
}

const ENDINGS: Record<Ending, string> = {
  done: "Finished.",
  daily_room: "Stopped for today: the rest of Resend's daily quota is kept for welcome and recovery emails. Start send again after 01:00 Swedish time, with the same code.",
  monthly_room: "Stopped: the rest of Resend's monthly quota is kept for welcome and recovery emails.",
  quota: "Stopped: Resend's quota is used up. Welcome and recovery emails fail too until it resets. See https://resend.com/settings/usage.",
  failures: "Stopped after several failures in a row. The reason is in the server log.",
  restart: "Stopped because the server restarted. Start send again with the same code.",
  error: "Stopped by an error on our side. The reason is in the server log.",
};

/** The real run. The caller has checked the code. The first email goes to Petter; if that fails, nobody else is written to. */
export async function sendNotice(deps: Deps, cutoff: string, text: NoticeText): Promise<RunResult> {
  const before = await figures(deps, cutoff, text.sha256);
  const first = await tellPetter(deps, "The account notice is being sent", [
    ...figureLines(before),
    `Time to send: about ${minutes(before.left)} min`,
    "",
    "You get a second email when it stops. If that does not come, run the workflow with test to see how far it got.",
  ]);
  const result: RunResult = took(first)
    ? await sendToAll(deps, cutoff, text, first)
    : { ending: isQuota(first) ? "quota" : "failures", sentNow: 0, refusedNow: 0, unknownNow: 0 };
  log.info({ label: "account-notice-result", ...result, text_sha256: text.sha256 }, "account-notice-result");
  const after = await figures(deps, cutoff, text.sha256);
  await tellPetter(deps, `The account notice: ${result.ending === "done" ? "finished" : "stopped"}`, [
    ENDINGS[result.ending],
    "",
    `Sent in this run: ${result.sentNow}`,
    ...(result.refusedNow ? [`Refused by Resend: ${result.refusedNow}. Running send again tries these again.`] : []),
    ...(result.unknownNow ? [`No clear answer from Resend: ${result.unknownNow}. Running send again within 23 hours settles these without a second email.`] : []),
    ...figureLines(after),
    "",
    `Fingerprint of the text (SHA-256): ${text.sha256}`,
    "The text, for your records:",
    "",
    `Subject: ${text.subject}`,
    "",
    text.body,
  ]);
  return result;
}
