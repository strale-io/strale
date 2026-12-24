/**
 * The notice period for accounts that existed before the monthly limit on free
 * calls (DEC-20261224-A) went live. Until EARLIER_ACCOUNTS_LIMITED_FROM their
 * calls to free tools are neither counted nor charged; newer accounts have the
 * limit at once.
 *
 * Both dates are here, and the texts are built from them. Prose copies are in
 * docs/api-quickstart.md, docs/claude-connector.md and README.md, checked by
 * free-calls-notice-period.docs.test.ts. The exception ends by itself on the second
 * date. How to remove it after that:
 * handoff/_general/from-code/2026-12-24-free-calls-notice-period.md.
 *
 * No imports: apps/web reads this file too.
 */

/**
 * Accounts created before this have the notice period. A midnight UTC, because
 * the texts give only the day. It must be after the deploy that starts the
 * limit, or an account made in between would get the limit without notice.
 */
export const LIMIT_LIVE_AT = "2026-12-29T00:00:00.000Z";

/** A midnight UTC. From here on the limit holds for every account; counting starts at zero. */
export const EARLIER_ACCOUNTS_LIMITED_FROM = "2027-02-01T00:00:00.000Z";

const day = (iso: string) =>
  `${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })} (UTC)`;

/** The one sentence the pricing page, the docs and the API's own descriptions carry. */
export const NOTICE_SENTENCE =
  `For accounts created before ${day(LIMIT_LIVE_AT)}, the limit starts on ${day(EARLIER_ACCOUNTS_LIMITED_FROM)}; until then their calls to free tools are not counted or charged.`;

/** What such an account is told in `free_calls` and in the wallet emails. */
export const NOTICE_TO_ACCOUNT =
  `The monthly limit on free calls starts on ${day(EARLIER_ACCOUNTS_LIMITED_FROM)} for this account. Until then calls to free tools are not counted or charged.`;

/** `createdMs` is NaN when the account's creation date cannot be read: then it counts as an earlier account. */
export function inNoticePeriod(createdMs: number, now: Date): boolean {
  return !(createdMs >= Date.parse(LIMIT_LIVE_AT)) && now.getTime() < Date.parse(EARLIER_ACCOUNTS_LIMITED_FROM);
}
