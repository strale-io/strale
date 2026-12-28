/**
 * One notice, by email, to everyone who had an account before a cut-off date:
 * the price changes of 1 January 2027. Started only by
 * .github/workflows/account-notice.yml through routes/internal-account-notice.ts.
 * Steps for Petter: docs/operations/account-notice.md.
 *
 * What keeps it from going wrong:
 * - The text comes from the caller. None is in this repository.
 * - A real run needs a code that a test run made at random and put only in the
 *   email to Petter. The server keeps its hash with the text, the cut-off date
 *   and the number of accounts, so a change in any of them refuses. Nothing in
 *   GitHub can produce one. The number itself is only in Petter's mailbox and
 *   the server log: GitHub's logs are public.
 * - One message per account. The row is claimed BEFORE the send, and the send
 *   carries an idempotency key. After a crash in between, the row says "tried,
 *   answer unknown". It is tried again only while Resend still remembers the
 *   key (24 hours) and only with the same text; Resend then answers with the
 *   first message instead of sending another. Later it is left for a person.
 * - An unclear one stays unclear until Resend confirms it, also when a retry is
 *   refused: the refusal is about the retry, and the first email may have arrived.
 * - It stops at the first quota error, after three faults in a row, before a
 *   restart, and while there is still room for welcome and recovery emails.
 * - Nobody can block the others: unclear ones go first and never count towards
 *   the stop, refused ones go last.
 *
 * Production writes: only `account_notices`, through the API's own connection.
 * It adds no purpose to lib/production-authority.ts, because no session may
 * start it: the authority is Petter's approval of that one workflow run.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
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
/** Faults at Resend or on our side. */
const MAX_FAULTS_IN_A_ROW = 3;
/** Refusals that look like the address itself. So many in a row are not about addresses. */
const MAX_BAD_ADDRESSES_IN_A_ROW = 10;
const RATE_LIMIT_PAUSE_MS = 5000;
const SEND_TIMEOUT_MS = 30_000;
/** Resend keeps a key for 24 hours; one hour of margin. */
const KEY_VALID_MS = 23 * 3_600_000;
const DAY_MS = 24 * 3_600_000;
/** Long enough for a run that takes several days on the free plan. */
const CODE_VALID_MS = 7 * DAY_MS;

/** Resend's free plan. Its limits hold unless an answer shows a paid plan. */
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

export type TextCause = "subject" | "subject_too_long" | "no_empty_line" | "no_message" | "bracket" | "todo" | "too_long";
/** Where the text is wrong. Holds nothing of the text, so it may be shown in a public log. */
export interface TextProblem { line: number; cause: TextCause }

/** "Subject: …", an empty line, then the message. A line of only white space counts as empty. */
export function parseText(raw: string): NoticeText | TextProblem {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n").map((l) => (/^[\s\u200b-\u200d\u2060]*$/.test(l) ? "" : l)).join("\n").trim().split("\n");
  const wrong = (line: number, cause: TextCause): TextProblem => ({ line, cause });
  const subject = /^Subject:\s*(\S.*)$/i.exec(lines[0]!)?.[1]?.trim();
  if (!subject) return wrong(1, "subject");
  if (subject.length > 200) return wrong(1, "subject_too_long");
  if (lines.length > 1 && lines[1] !== "") return wrong(2, "no_empty_line");
  const body = lines.slice(2).join("\n").replace(/^\n+/, "");
  if (!body) return wrong(3, "no_message");
  const bracket = lines.findIndex((l) => /[[\]{}]/.test(l));
  if (bracket >= 0) return wrong(bracket + 1, "bracket");
  const todo = lines.findIndex((l) => /\b(TODO|TBD)\b/.test(l));
  if (todo >= 0) return wrong(todo + 1, "todo");
  if (body.length > 20_000) return wrong(lines.length, "too_long");
  return { subject, body, sha256: createHash("sha256").update(`Subject: ${subject}\n\n${body}`).digest("hex") };
}

/** The date means midnight UTC. */
export function parseCutoff(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^20\d\d-\d\d-\d\d$/.test(raw)) return null;
  const iso = `${raw}T00:00:00.000Z`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) || new Date(ms).toISOString() !== iso ? null : iso;
}

const eligible = (cutoff: string) => sql`(users.created_at < ${cutoff}::timestamptz
  AND users.deleted_at IS NULL AND users.email NOT LIKE '%@deleted.local'
  AND NOT (${internalAccountEmailExclusionSql()}))`;
const at = (ms: number) => sql`${new Date(ms).toISOString()}::timestamptz`;

const inkey = (deps: Pick<Deps, "now">, textSha: string) =>
  sql`(n.attempted_at > ${at(deps.now() - KEY_VALID_MS)} AND n.text_sha256 = ${textSha})`;
const noAnswer = sql`(n.user_id IS NOT NULL AND n.sent_at IS NULL AND n.refusal IS NULL)`;

export interface Figures {
  /** Every account the notice is for, sent or not. The number the code covers. */
  accounts: number;
  sent: number;
  /** The next run tries these: never tried, refused before, and unclear. */
  left: number;
  refused: number;
  /** Tried, no clear answer, and safe to try again until `unclearUntil`. */
  unclear: number;
  unclearUntil: number | null;
  /** Tried, no clear answer, and too late or changed to try again safely. */
  unresolved: number;
}

export async function figures(deps: Pick<Deps, "db" | "now">, cutoff: string, textSha: string): Promise<Figures> {
  const [r] = (await deps.db.execute(sql`
    SELECT count(*)::int AS accounts,
           count(n.sent_at)::int AS sent,
           count(*) FILTER (WHERE n.sent_at IS NULL AND n.refusal IS NOT NULL)::int AS refused,
           count(*) FILTER (WHERE ${noAnswer} AND ${inkey(deps, textSha)})::int AS unclear,
           (extract(epoch FROM min(n.attempted_at) FILTER (WHERE ${noAnswer} AND ${inkey(deps, textSha)})) * 1000)::bigint::text AS oldest_unclear,
           count(*) FILTER (WHERE ${noAnswer} AND NOT ${inkey(deps, textSha)})::int AS unresolved
      FROM users LEFT JOIN account_notices n ON n.user_id = users.id AND n.notice = ${NOTICE}
     WHERE ${eligible(cutoff)}`)) as Array<Record<"accounts" | "sent" | "refused" | "unclear" | "unresolved", number> & { oldest_unclear: string | null }>;
  const { oldest_unclear, ...f } = r!;
  return { ...f, left: f.accounts - f.sent - f.unresolved, unclearUntil: oldest_unclear === null ? null : Number(oldest_unclear) + KEY_VALID_MS };
}

/** For Petter's mailbox only: whom to look up in Resend's list. */
async function unresolvedAddresses(deps: Deps, cutoff: string, textSha: string): Promise<string[]> {
  const rows = (await deps.db.execute(sql`
    SELECT users.email FROM users JOIN account_notices n ON n.user_id = users.id AND n.notice = ${NOTICE}
     WHERE ${eligible(cutoff)} AND ${noAnswer} AND NOT ${inkey(deps, textSha)} ORDER BY users.email`)) as Array<{ email: string }>;
  return rows.map((r) => r.email);
}

const hashOf = (code: string) => createHash("sha256").update(code).digest("hex");

/** Random, so that no secret in GitHub can produce one. Only its hash is stored. */
async function issueCode(deps: Deps, cutoff: string, textSha: string, accounts: number): Promise<string> {
  const code = randomBytes(8).toString("hex").replace(/^(.{8})/, "$1-");
  await deps.db.execute(sql`
    INSERT INTO account_notice_codes (code_sha256, notice, text_sha256, cutoff, accounts, issued_at)
    VALUES (${hashOf(code)}, ${NOTICE}, ${textSha}, ${cutoff}::timestamptz, ${accounts}, ${at(deps.now())})`);
  return code;
}

export type CodeProblem = "code_missing" | "code_unknown" | "text_or_date_changed" | "accounts_changed";
/** Null when a test run issued this code, not too long ago, for exactly this text, date and number of accounts. */
export async function checkCode(deps: Pick<Deps, "db" | "now">, given: unknown, cutoff: string, textSha: string, accounts: number): Promise<CodeProblem | null> {
  const code = typeof given === "string" ? given.trim().toLowerCase() : "";
  if (!code) return "code_missing";
  const [issued] = (await deps.db.execute(sql`
    SELECT text_sha256 = ${textSha} AND cutoff = ${cutoff}::timestamptz AS same, accounts FROM account_notice_codes
     WHERE code_sha256 = ${hashOf(code)} AND notice = ${NOTICE} AND issued_at > ${at(deps.now() - CODE_VALID_MS)}`)) as Array<{ same: boolean; accounts: number }>;
  if (!issued) return "code_unknown";
  if (!issued.same) return "text_or_date_changed";
  return issued.accounts === accounts ? null : "accounts_changed";
}

/**
 * Takes the account for this run, or null when it must not be written to.
 * The key holds the time of the first try whose answer is unknown, so a retry
 * of that one reuses it. After a clear refusal the time, and so the key, is new:
 * Resend may answer an old key with the old refusal.
 * `firstUse`: no earlier try with this key, so a refusal means that nothing went out.
 */
async function claim(deps: Deps, cutoff: string, textSha: string, userId: string): Promise<{ to: string; key: string; firstUse: boolean } | null> {
  const now = deps.now();
  const rows = (await deps.db.execute(sql`
    WITH claimed AS (
      INSERT INTO account_notices (notice, user_id, text_sha256, attempted_at)
      SELECT ${NOTICE}, users.id, ${textSha}, ${at(now)} FROM users
       WHERE users.id = ${userId}::uuid AND ${eligible(cutoff)}
      ON CONFLICT (notice, user_id) DO UPDATE SET
        text_sha256 = excluded.text_sha256,
        attempted_at = CASE WHEN account_notices.refusal IS NOT NULL THEN excluded.attempted_at ELSE account_notices.attempted_at END,
        refusal = NULL
      WHERE account_notices.sent_at IS NULL AND (
        account_notices.refusal IS NOT NULL
        OR (account_notices.attempted_at > ${at(now - KEY_VALID_MS)} AND account_notices.text_sha256 = excluded.text_sha256))
      RETURNING user_id, attempted_at)
    SELECT users.email, floor(extract(epoch FROM claimed.attempted_at) * 1000)::bigint::text AS tried
      FROM users JOIN claimed ON claimed.user_id = users.id`)) as Array<{ email: string; tried: string }>;
  return rows[0] ? { to: rows[0].email, key: `${NOTICE}:${userId}:${rows[0].tried}`, firstUse: rows[0].tried === String(now) } : null;
}

function used(answer: MailAnswer, header: string): number | null {
  const n = Number.parseInt(answer.headers?.[header] ?? "", 10);
  return Number.isInteger(n) ? n : null;
}
const usedToday = (a: MailAnswer) => used(a, "x-resend-daily-quota");
const usedThisMonth = (a: MailAnswer) => used(a, "x-resend-monthly-quota");

/**
 * How much of the free plan is used, or null on a paid plan. Resend gives the
 * monthly count to everyone and the daily count to the free plan only, so a
 * monthly count alone means a paid plan. With neither we cannot tell, and the
 * free plan's limits hold. Our own count is then the only one: every notice that
 * went out or may have, today (UTC) and in the last 31 days. The few emails to
 * Petter are not in it; the reserve covers them.
 */
async function freePlanUse(deps: Pick<Deps, "db" | "now">, answer: MailAnswer): Promise<{ today: number; month: number } | null> {
  if (usedToday(answer) === null && usedThisMonth(answer) !== null) return null;
  const midnight = Math.floor(deps.now() / DAY_MS) * DAY_MS;
  const [own] = (await deps.db.execute(sql`
    SELECT count(*) FILTER (WHERE coalesce(sent_at, attempted_at) >= ${at(midnight)})::int AS today, count(*)::int AS month
      FROM account_notices WHERE refusal IS NULL AND coalesce(sent_at, attempted_at) > ${at(deps.now() - 31 * DAY_MS)}`)) as Array<{ today: number; month: number }>;
  return { today: Math.max(own!.today, usedToday(answer) ?? 0), month: Math.max(own!.month, usedThisMonth(answer) ?? 0) };
}

/** Null when there is room. */
async function roomGone(deps: Deps, answer: MailAnswer): Promise<"daily_room" | "monthly_room" | null> {
  const use = await freePlanUse(deps, answer);
  if (!use) return null;
  if (use.today >= FREE_PLAN.daily - RESERVE.daily) return "daily_room";
  return use.month >= FREE_PLAN.monthly - RESERVE.monthly ? "monthly_room" : null;
}

const took = (a: MailAnswer) => Boolean(a.id) && !a.error;
const isQuota = (a: MailAnswer) => a.error?.name === "daily_quota_exceeded" || a.error?.name === "monthly_quota_exceeded";
/**
 * About this one address. The same text just went to Petter in the test that
 * issued the code, so the recipient is what differs. 401, 403, 404 and 429 are about us.
 */
const isBadAddress = (a: MailAnswer) => a.error?.status === 400 || a.error?.status === 422;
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
      SELECT users.id, ${noAnswer} AS unclear, n.user_id IS NULL AS untried FROM users LEFT JOIN account_notices n ON n.user_id = users.id AND n.notice = ${NOTICE}
       WHERE ${eligible(cutoff)} AND n.sent_at IS NULL
       ORDER BY CASE WHEN n.user_id IS NULL THEN 1 WHEN n.refusal IS NULL THEN 0 ELSE 2 END, users.created_at, users.id`)) as Array<{ id: string; unclear: boolean; untried: boolean }>;
    // The last answer that said how much of the quota is used; a refusal may not.
    let quota = first;
    let faults = 0;
    let badAddresses = 0;
    for (const { id, unclear, untried } of people) {
      if (deps.stopping()) return end("restart");
      // An unclear one may use the reserve: there are few, and Resend forgets its key after a day.
      const full = unclear ? null : await roomGone(deps, quota);
      if (full) return end(full);
      const startedAt = deps.now();
      const claimed = await claim(deps, cutoff, text.sha256, id);
      if (!claimed) continue;
      const mine = sql`notice = ${NOTICE} AND user_id = ${id}::uuid`;
      const last = await deps.mail({ to: claimed.to, subject: text.subject, text: text.body }, claimed.key);
      // Once a daily count has shown the free plan, only another daily count replaces it.
      if (usedToday(last) !== null || (usedToday(quota) === null && usedThisMonth(last) !== null)) quota = last;
      if (took(last)) {
        await deps.db.execute(sql`UPDATE account_notices SET sent_at = ${at(deps.now())}, provider_message_id = ${last.id!} WHERE ${mine}`);
        result.sentNow++;
        faults = badAddresses = 0;
      } else {
        log.warn({ label: "account-notice-not-sent", error: last.error?.name ?? "no_id", status: last.error?.status ?? null }, "account-notice-not-sent");
        // Refused on a retry: the try before it may have gone out, so it stays unclear and keeps its key.
        if (isRefusal(last) && claimed.firstUse) {
          result.refusedNow++;
          await deps.db.execute(sql`UPDATE account_notices SET refusal = ${last.error!.name.slice(0, 64)} WHERE ${mine}`);
        } else result.unknownNow++;
        if (isQuota(last)) return end("quota");
        // Neither count may stop on someone tried before, or the same few would stop every run.
        if (isBadAddress(last)) badAddresses += untried ? 1 : 0;
        else faults += unclear ? 0 : 1;
        if (faults >= MAX_FAULTS_IN_A_ROW || badAddresses >= MAX_BAD_ADDRESSES_IN_A_ROW) return end("failures");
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

const swedish = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Stockholm", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(ms);

const figureLines = (f: Figures, lookUp: string[]) => [
  `Accounts the email is for: ${f.accounts}`,
  `Already sent: ${f.sent}`,
  `Still to send: ${f.left}`,
  ...(f.refused ? [`Of these, refused by Resend before: ${f.refused}. The next run tries them again, last.`] : []),
  ...(f.unclearUntil !== null ? [`Of these, no clear answer from Resend: ${f.unclear}. Run send again before ${swedish(f.unclearUntil)} Swedish time. That settles them without a second email.`] : []),
  ...(lookUp.length ? ["", `No clear answer, and too late to try again: ${lookUp.length}. Look each one up at https://resend.com/emails. If the notice is there, it was sent. If not, forward the notice to them yourself:`, ...lookUp, ""] : []),
];

async function planLines(deps: Deps, answer: MailAnswer, left: number): Promise<string[]> {
  const use = await freePlanUse(deps, answer);
  if (!use) return ["Resend's answer shows a paid plan, which has no daily limit."];
  const room = Math.max(0, FREE_PLAN.daily - RESERVE.daily - use.today);
  return [
    usedToday(answer) === null
      ? `Resend does not say which plan we have, so the free plan's limit of ${FREE_PLAN.daily} emails a day is used. We count ${use.today} of these notices today.`
      : `Resend has counted ${use.today} of ${FREE_PLAN.daily} emails today (free plan).`,
    `${RESERVE.daily} are kept for welcome and recovery emails, so about ${room} can go out today.`,
    ...(left > room ? ["That is not enough for everyone. The sending stops when the room is used. Start it again after 01:00 Swedish time the next day, with the same code."] : []),
  ];
}

async function tellPetter(deps: Deps, subject: string, lines: string[]): Promise<MailAnswer> {
  const answer = await deps.mail({ to: PETTER, subject, text: lines.join("\n") }, `account-notice-to-petter:${randomUUID()}`);
  if (!took(answer)) logError("account-notice-to-petter-failed", new Error(answer.error?.name ?? "no id"));
  return answer;
}

/** The exact email, then the figures and the code, both to Petter. Writes to nobody else. */
export async function sendTest(deps: Deps, cutoff: string, text: NoticeText): Promise<boolean> {
  const f = await figures(deps, cutoff, text.sha256);
  const lookUp = await unresolvedAddresses(deps, cutoff, text.sha256);
  const copy = await deps.mail({ to: PETTER, subject: text.subject, text: text.body }, `account-notice-test:${randomUUID()}`);
  if (!took(copy)) {
    logError("account-notice-test-failed", new Error(copy.error?.name ?? "no id"));
    return false;
  }
  const code = await issueCode(deps, cutoff, text.sha256, f.accounts);
  return took(await tellPetter(deps, "Before you send: figures and code for the account notice", [
    "The email just before this one is exactly what each account holder would get. This test sent nothing to them.",
    "",
    ...figureLines(f, lookUp),
    `Accounts created before: ${cutoff.slice(0, 10)} (midnight UTC)`,
    ...(Date.parse(cutoff) > deps.now() ? ["That date is still ahead. Anyone who signs up before it is not in the figures yet, and the code stops working when they do."] : []),
    `Time to send: about ${minutes(f.left)} min`,
    ...(await planLines(deps, copy, f.left)),
    "",
    `Code: ${code}`,
    `It works until ${swedish(deps.now() + CODE_VALID_MS)} Swedish time, for this text, date and number of accounts only.`,
    "",
    "To send it, run the workflow Account notice again, choose send, and enter the same date and this code. If you do not want to send it, do nothing.",
    `Fingerprint of the text (SHA-256): ${text.sha256}`,
  ]));
}

/** "finished" only when nobody is left and no answer is unclear. */
function resultSubject(ending: Ending, f: Figures): string {
  const start = "The account notice: ";
  if (f.unclearUntil !== null) return `${start}${f.unclear} unclear, run send again before ${swedish(f.unclearUntil)}`;
  if (f.unresolved) return `${start}${f.unresolved} unclear, look them up in Resend`;
  if (ending !== "done") return `${start}stopped, ${f.left} left`;
  return f.refused ? `${start}finished, except ${f.refused} that Resend refused` : `${start}finished`;
}

const ENDINGS: Record<Ending, string> = {
  done: "Everyone has been tried.",
  daily_room: "Stopped for today: the rest of Resend's daily quota is kept for welcome and recovery emails. Start send again after 01:00 Swedish time, with the same code.",
  monthly_room: "Stopped: the rest of Resend's monthly quota is kept for welcome and recovery emails.",
  quota: "Stopped: Resend's quota is used up. Welcome and recovery emails fail too until it resets. See https://resend.com/settings/usage.",
  failures: "Stopped after several failures in a row. The reason is in the server log. Start send again once it is fixed.",
  restart: "Stopped because the server restarted. Start send again with the same code.",
  error: "Stopped by an error on our side. The reason is in the server log.",
};

/** The real run. The caller has checked the code. The first email goes to Petter; if that fails, nobody else is written to. */
export async function sendNotice(deps: Deps, cutoff: string, text: NoticeText): Promise<RunResult> {
  const before = await figures(deps, cutoff, text.sha256);
  const first = await tellPetter(deps, "The account notice is being sent", [
    ...figureLines(before, []),
    `Time to send: about ${minutes(before.left)} min`,
    "",
    "You get a second email when it stops. If that does not come, run the workflow with test to see how far it got.",
  ]);
  const result: RunResult = took(first)
    ? await sendToAll(deps, cutoff, text, first)
    : { ending: isQuota(first) ? "quota" : "failures", sentNow: 0, refusedNow: 0, unknownNow: 0 };
  log.info({ label: "account-notice-result", ...result, text_sha256: text.sha256 }, "account-notice-result");
  const after = await figures(deps, cutoff, text.sha256);
  await tellPetter(deps, resultSubject(result.ending, after), [
    ENDINGS[result.ending],
    "",
    `Sent in this run: ${result.sentNow}`,
    ...figureLines(after, await unresolvedAddresses(deps, cutoff, text.sha256)),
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
