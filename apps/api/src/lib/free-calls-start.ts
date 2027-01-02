/**
 * When the monthly limit on an account's free calls (DEC-20261224-A) starts.
 * Before an account's start its calls to free tools are neither counted nor
 * charged; from then on it has the limit, and counting starts at zero.
 *
 * Both dates are the same now: one start for every account. To give the
 * accounts that exist at the start a later one, change only
 * EARLIER_ACCOUNTS_LIMITED_FROM, before that day comes. The texts are built from
 * the dates, and the ones about a start still to come are written through
 * limitStartNotice, so they drop out once it has passed.
 * packages/mcp-server/src/tools.ts has a copy of the sentence and the date;
 * free-calls-start.docs.test.ts fails until they match. The docs and READMEs
 * state the rule as it is since the start.
 *
 * No imports: apps/web reads this file too.
 */

/** A midnight UTC, because the texts give only the day. No account is limited before it. */
export const LIMIT_LIVE_AT = "2027-01-01T00:00:00.000Z";

/** A midnight UTC, LIMIT_LIVE_AT or later: the start for accounts created before LIMIT_LIVE_AT. */
export const EARLIER_ACCOUNTS_LIMITED_FROM = "2027-01-01T00:00:00.000Z";

export interface StartDates {
  live: string;
  earlierAccounts: string;
}
const DATES: StartDates = { live: LIMIT_LIVE_AT, earlierAccounts: EARLIER_ACCOUNTS_LIMITED_FROM };

const day = (iso: string) =>
  `${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })} (UTC)`;

/**
 * The start for one account. `createdMs` is NaN when its creation date cannot
 * be read: then it counts as an earlier account.
 */
export function limitStartsAt(createdMs: number, dates: StartDates = DATES): string {
  return createdMs >= Date.parse(dates.live) ? dates.live : dates.earlierAccounts;
}

export function limitStartSentence({ live, earlierAccounts }: StartDates = DATES): string {
  return live === earlierAccounts
    ? `The monthly limit for accounts starts on ${day(live)}. Until then calls to free tools with an API key are not counted or charged.`
    : `For accounts created before ${day(live)}, the limit starts on ${day(earlierAccounts)}; until then their calls to free tools are not counted or charged.`;
}

/** The sentence about the start. Only the published MCP package's copy is compared with it; ask limitStartNotice what to show. */
export const LIMIT_START_SENTENCE = limitStartSentence();

/** That sentence until every account's start is past, then "": what the site and the API show. */
export const limitStartNotice = (now: Date, dates: StartDates = DATES): string =>
  now.getTime() < Date.parse(dates.earlierAccounts) ? limitStartSentence(dates) : "";

/** What an account is told in `free_calls` and in the wallet emails before its start. */
export const limitStartNote = (startsAt: string): string =>
  `The monthly limit on free calls starts on ${day(startsAt)} for this account. Until then calls to free tools are not counted or charged.`;
