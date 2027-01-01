/**
 * One run of the daily mail check: read what is new, save reply drafts, tell the
 * founder what happened. It never sends from the mailbox (see mailbox.ts).
 *
 * A mail is finished only when a summary that lists it was accepted. So a run that
 * stops halfway is simply done again, and the thread itself shows which drafts
 * already exist.
 */
import type { alertOnce } from "../alert-once.js";
import { log } from "../log.js";
import { errorCode, MailCheckError, stockholm, type MailCheckConfig, type MailCheckSettings } from "./config.js";
import type { Mailbox, MailHeader, SentMail } from "./mailbox.js";
import { summaryLine } from "./reply-rules.js";
import { hashState, makeSignInLink, type Tokens } from "./sign-in.js";
import type { MailCheckStore } from "./store.js";
import type { MailToJudge, Suggestion } from "./suggest.js";
import { buildSummary, quietSummary, signInMail, type Automatic, type Listed, type SendToOwner } from "./summary.js";

export const MAX_MAILS_PER_RUN = 150;
const MAX_LISTED_PER_FOLDER = 400;
const FIRST_LOOK_BACK_MS = 3 * 86_400_000;
/** Mail can arrive a little out of order, so each run looks back past the last one. */
const OVERLAP_MS = 2 * 3_600_000;
const QUIET_SIGN_OF_LIFE_MS = 7 * 86_400_000;
const EARLIEST_HOUR = 7;
const SIGN_IN_HOURS = 10;
const ALERT_COOLDOWN_MS = 20 * 3_600_000;
/** Our own last summary arrives in the mailbox too, around the time it was noted as sent. */
const SUMMARY_ARRIVES_MS = { before: 10 * 60_000, after: 2 * 3_600_000 };
/** This many more mails that failed than mails that worked: Microsoft is in trouble, not a mail. */
const OUTAGE_LEAD = 5;
/** Trouble that can belong to one mail. A lost sign-in, a limit or our own database concerns them all. */
const ONE_MAIL = /^(?:mailbox_(?:http_(?!401|403|408|429)\d{3}|unreachable|answer_too_large|answer_unreadable|request_not_allowed)|draft_not_confirmed)$/;

export interface RunDeps {
  settings: MailCheckSettings;
  store: MailCheckStore;
  openMailbox(accessToken: string): Mailbox;
  renew(config: MailCheckConfig, refreshToken: string): Promise<Tokens>;
  redeem(config: MailCheckConfig, code: string, verifier: string): Promise<Tokens>;
  facts(): Promise<string>;
  suggest(mail: MailToJudge, context: { facts: string; month: string; spend: MailCheckStore }): Promise<Suggestion>;
  send(config: MailCheckConfig): SendToOwner;
  alert: typeof alertOnce;
  now(): Date;
  sleep(ms: number): Promise<void>;
}

export type Outcome = "off" | "not_due" | "already_running" | "ok" | "failed";

/** Trying again in an hour cannot fix these, so they are reported at once. */
const TELL_AT_ONCE = /^(?:settings_incomplete|sign_in_(?:mail_not_sent|can_send_mail|other_account|lacks_mail_access|invalid_client|unauthorized_client|invalid_request)|mailbox_http_40[13])$/;

export async function runMailCheck(deps: RunDeps): Promise<Outcome> {
  const { store, settings } = deps;
  const today = stockholm(deps.now());
  if (settings.state === "off") {
    await store.noteOff(today.day);
    return "off";
  }
  if (today.hour < EARLIEST_HOUR || (await store.doneOn(today.day))) return "not_due";
  const run = await store.begin(today.day);
  if (run === null) return "already_running";
  try {
    if (settings.state === "incomplete") throw new MailCheckError("settings_incomplete");
    await check(deps, settings.config, run);
    return "ok";
  } catch (err) {
    const code = errorCode(err);
    log.error({ label: "mail-check-failed", code }, "mail-check-failed");
    const failures = await store.fail(run, today.day, code);
    // An unanswered sign-in link is already in the founder's inbox; the watcher follows up.
    if (code !== "sign_in_not_done" && (TELL_AT_ONCE.test(code) || failures >= 2)) {
      const missing = settings.state === "incomplete" ? `\n\nMissing or wrong on the service: ${settings.missing.join(", ")}.` : "";
      await deps.alert("mail-check-failed", ALERT_COOLDOWN_MS, {
        severity: "warning",
        subject: "The daily mail check did not finish",
        body: `Today's mail has not been read, or its summary was not sent. Code: ${code}.${missing}\n\n`
          + "The next run picks up everything this one missed. What each code means is in docs/operations/daily-mail-check.md.",
      });
    }
    return "failed";
  }
}

async function check(deps: RunDeps, config: MailCheckConfig, run: number): Promise<void> {
  const { store } = deps;
  const send = deps.send(config);
  const mailbox = deps.openMailbox(await signIn(deps, config, run, send));
  const startedAt = deps.now();
  const facts = await deps.facts();

  const before = await store.readThrough();
  const since = new Date(before ? Date.parse(before) - OVERLAP_MS : startedAt.getTime() - FIRST_LOOK_BACK_MS).toISOString();
  const inbox = await mailbox.list("inbox", since, MAX_LISTED_PER_FOLDER);
  const junk = await mailbox.list("junkemail", since, MAX_LISTED_PER_FOLDER);
  const keyOf = (mail: MailHeader) => config.keys.messageKey(mail.id);
  const seen = await store.messages([...inbox.mails, ...junk.mails].map(keyOf));
  const waiting = [...inbox.mails, ...junk.mails]
    .filter((mail) => !seen.get(keyOf(mail))?.reported)
    .sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  const batch = waiting.slice(0, MAX_MAILS_PER_RUN);

  // When something was left out, the next run starts exactly there.
  const stops = [
    waiting.length > batch.length && batch.at(-1),
    inbox.more && inbox.mails.at(-1),
    junk.more && junk.mails.at(-1),
  ].filter((mail): mail is MailHeader => typeof mail === "object").map((mail) => Date.parse(mail.receivedAt) + OVERLAP_MS);
  const readThrough = new Date(stops.length ? Math.min(...stops) : startedAt.getTime()).toISOString();

  const domain = config.mailbox.slice(config.mailbox.indexOf("@"));
  const isOurs = (address: string) => address.endsWith(domain);
  /** The two senders our systems use towards this mailbox. A sender can be forged, so these are listed too. */
  const isAutomatic = (mail: MailHeader) => mail.folder === "inbox"
    && (mail.fromAddress === `noreply${domain}` || (mail.fromAddress === config.mailbox && mail.fromName === "Strale Digest"));
  const sent = batch.length ? await mailbox.sentSince(since) : [];
  const lastSummary = await store.lastSummaryAt();
  const listed: Listed[] = [];
  const automatic = new Map<string, Automatic>();
  let automaticNews = 0;
  let summarySeen = false;
  let limitReached = false;
  /** Mails that were read and dealt with, mails that failed, and what those that fail for the first time said. */
  let worked = 0;
  let failed = 0;
  let newTrouble: unknown = null;

  for (const mail of batch) {
    await store.beat(run);
    const about = {
      who: who(mail), subject: summaryLine(mail.subject, 80) || "no subject", junk: mail.folder === "junkemail",
      hasAttachments: mail.hasAttachments, cut: false,
    };
    if (isAutomatic(mail)) {
      const group = `${about.who}\n${about.subject}`;
      automatic.set(group, { who: about.who, subject: about.subject, count: (automatic.get(group)?.count ?? 0) + 1 });
      // Or each summary would be the next day's news, for ever.
      if (!summarySeen && isLastSummary(mail, lastSummary)) summarySeen = true;
      else automaticNews++;
      continue;
    }
    if (isOurs(mail.fromAddress)) {
      listed.push({ ...about, outcome: "claimed", line: mail.folder === "junkemail" ? "Outlook put it in Junk, so it may be forged." : "It is not one of our automatic mails." });
      continue;
    }
    const progress = { read: false, marked: false };
    try {
      listed.push({ ...about, ...(await handle(mail, progress)) });
      if (progress.read) worked++;
    } catch (err) {
      const code = errorCode(err);
      if (!ONE_MAIL.test(code)) throw err;
      log.warn({ label: "mail-check-one-mail-failed", code }, "mail-check-one-mail-failed");
      if (++failed - worked >= OUTAGE_LEAD) throw err;
      if (!progress.marked) await store.mark(keyOf(mail), "unread");
      if (["unread", "drafting"].includes(seen.get(keyOf(mail))?.state ?? "")) {
        listed.push({
          ...about, outcome: "decision", line: "It could not be read: Microsoft gave an error for it in two runs.",
          recommendation: "Open it yourself. It is not tried again.",
        });
      } else newTrouble ??= err;
    }
  }
  // The next run tries again. Drafts already saved are found in their threads, and nothing counts as listed yet.
  if (newTrouble) throw newTrouble;

  const more = stops.length > 0;
  const quietTooLong = !lastSummary || startedAt.getTime() - Date.parse(lastSummary) >= QUIET_SIGN_OF_LIFE_MS;
  const news = listed.length > 0 || automaticNews > 0 || more;
  const summary = news
    ? buildSummary({ at: startedAt, listed, automatic: [...automatic.values()], more, limitReached })
    : quietTooLong ? quietSummary : null;
  if (summary && !(await send(summary))) throw new MailCheckError("summary_not_sent");
  if (failed > worked) {
    await deps.alert("mail-check-unread", ALERT_COOLDOWN_MS, {
      severity: "warning",
      subject: "The daily mail check could not read most of today's mail",
      body: `Microsoft gave an error for ${failed} of the ${failed + worked} mails it tried, in two runs. They are listed in today's summary as not read. Open them yourself.`,
    });
  }

  await store.markReported(batch.map(keyOf));
  const count = (outcome: Listed["outcome"]) => listed.filter((m) => m.outcome === outcome).length;
  const counts = { drafts: count("draft"), decisions: count("decision"), skipped: batch.length - count("draft") - count("decision") };
  await store.finish(run, { readThrough, ...counts, summarySent: summary !== null });
  await store.cleanUp();
  log.info({ label: "mail-check-done", ...counts, more, limit_reached: limitReached }, "mail-check-done");

  type Result = Pick<Listed, "outcome" | "line"> & Partial<Pick<Listed, "recommendation" | "cut">>;

  async function handle(mail: MailHeader, progress: { read: boolean; marked: boolean }): Promise<Result> {
    const skip = (line: string): Result => ({ outcome: "skipped", line });
    const decide = (line: string, recommendation: string): Result => ({ outcome: "decision", line, recommendation });
    if (!mail.fromAddress) return skip("It has no sender.");

    const key = keyOf(mail);
    const earlier = seen.get(key)?.state;
    const later = (at: string) => Date.parse(at) > Date.parse(mail.receivedAt);
    const thread = mail.conversationId ? (await mailbox.thread(mail.conversationId))?.filter((m) => m.id !== mail.id) : [];
    if (wroteLater(sent, mail) || thread?.some((m) => !m.isDraft && isOurs(m.fromAddress) && later(m.at))) return skip("Already answered.");
    if (thread?.some((m) => m.isDraft && later(m.at))) {
      if (earlier !== "drafting" && earlier !== "drafted") return skip("There is already a draft in this thread.");
      progress.read = true; // in that earlier run
      return {
        outcome: "draft", line: "The draft was written in a run that stopped halfway.",
        ...(earlier === "drafting" ? { recommendation: "Check who it goes to before you send it." } : {}),
      };
    }
    if (earlier === "drafted") return skip("A draft was written earlier and is no longer in the thread.");
    if (!thread) return decide("The thread is too long to check for earlier answers.", "Open it yourself.");
    if (thread.some((m) => !m.isDraft && !isOurs(m.fromAddress) && later(m.at))) return skip("A newer mail in the same thread is handled instead.");
    if (limitReached) return decide("Not read by the AI, because this month's limit is used up.", "Open it yourself.");

    let suggestion: Suggestion;
    let cut = false;
    try {
      const body = await mailbox.text(mail.id);
      cut = body.cut;
      progress.read = true;
      suggestion = await deps.suggest({
        fromName: mail.fromName, fromAddress: mail.fromAddress, subject: mail.subject, text: body.text, cut,
        hasAttachments: mail.hasAttachments, mayReply: !mail.replyToOther && !NO_REPLY.test(mail.fromAddress),
      }, { facts, month: stockholm(deps.now()).month, spend: store });
    } catch (err) {
      const code = errorCode(err);
      if (code === "mailbox_http_404") return skip("It was deleted before it could be read.");
      if (code === "mailbox_answer_too_large" || code === "prompt_too_large") return decide("It is too large to read.", "Open it yourself.");
      if (code !== "monthly_limit_reached") throw err;
      limitReached = true;
      await deps.alert(`mail-check-limit:${stockholm(deps.now()).month}`, 31 * 86_400_000, {
        severity: "warning",
        audience: "founder", // only the founder can raise it
        subject: "The mail check has used this month's EUR 10",
        body: "New mail is still listed in the daily summary, but not read by the AI and without drafts, until the next month starts.",
      });
      return decide("Not read by the AI, because this month's limit is used up.", "Open it yourself.");
    }
    if (suggestion.category === "skip") return { ...skip(suggestion.reason), cut };
    if (suggestion.category === "decision") return { ...decide(suggestion.reason, suggestion.recommendation), cut };

    await store.mark(key, "drafting");
    progress.marked = true;
    try {
      const draft = await mailbox.createReplyDraft(mail.id, mail.fromAddress, suggestion.reply);
      await store.mark(key, "drafted");
      return {
        outcome: "draft", line: suggestion.reason, cut,
        ...(draft.recipientsCorrect ? {} : { recommendation: "Check who it goes to before you send it: Outlook added someone." }),
      };
    } catch (err) {
      if (!/^mailbox_http_4(?!01|03|08|29)\d\d$/.test(errorCode(err))) {
        progress.read = false;
        throw err;
      }
      return { ...decide(suggestion.reason, "Answer it yourself. Outlook did not accept the draft."), cut };
    }
  }
}

const NO_REPLY = /^(?:[^@]*[._+-])?(?:no[._-]?reply|do[._-]?not[._-]?reply|mailer-daemon|postmaster|bounces?)(?:[._+-][^@]*)?@/i;

function wroteLater(sent: SentMail[], mail: MailHeader): boolean {
  return sent.some((s) => s.to.includes(mail.fromAddress) && Date.parse(s.at) > Date.parse(mail.receivedAt));
}

function isLastSummary(mail: MailHeader, lastSummary: string | null): boolean {
  const late = lastSummary ? Date.parse(mail.receivedAt) - Date.parse(lastSummary) : NaN;
  return mail.subject.startsWith("Mail check: ") && late >= -SUMMARY_ARRIVES_MS.before && late <= SUMMARY_ARRIVES_MS.after;
}

function who(mail: MailHeader): string {
  const address = /^[a-z0-9._%+'-]{1,64}@[a-z0-9.-]{1,120}$/.test(mail.fromAddress) ? mail.fromAddress : "unusual address";
  const name = summaryLine(mail.fromName, 60);
  return name ? `${name} (${address})` : address;
}

/** An access token: from the stored sign-in, or from a new one made through a mailed link. */
async function signIn(deps: RunDeps, config: MailCheckConfig, run: number, send: SendToOwner): Promise<string> {
  const { store } = deps;
  const keep = async (tokens: Tokens) => {
    await store.saveToken(config.keys.seal(tokens.refreshToken, "refresh-token"));
    return tokens.accessToken;
  };
  const sealed = await store.token();
  if (sealed) {
    try {
      return await keep(await deps.renew(config, config.keys.open(sealed, "refresh-token")));
    } catch (err) {
      if (!["sign_in_needed", "seal_unreadable"].includes(errorCode(err))) throw err;
      log.warn({ label: "mail-check-sign-in-ended" }, "mail-check-sign-in-ended");
      await store.saveToken(null);
    }
  }

  const link = makeSignInLink(config);
  const state = hashState(link.state);
  const until = deps.now().getTime() + SIGN_IN_HOURS * 3_600_000;
  await store.openLink(state, new Date(until).toISOString());
  if (!(await send(signInMail(link.url, SIGN_IN_HOURS)))) throw new MailCheckError("sign_in_mail_not_sent");
  // Microsoft's code lasts about a minute, so look often.
  for (let i = 0; deps.now().getTime() < until; i++) {
    const code = await store.takeCode(state);
    if (code) return keep(await deps.redeem(config, code, link.verifier));
    if (i % 12 === 0) await store.beat(run);
    await deps.sleep(5_000);
  }
  throw new MailCheckError("sign_in_not_done");
}
