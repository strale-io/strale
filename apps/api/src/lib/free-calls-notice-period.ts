/**
 * The notice period for accounts that existed before the monthly limit on free
 * calls (DEC-20261224-A) went live. Until EARLIER_ACCOUNTS_LIMITED_FROM their
 * calls to free tools are neither counted nor charged; newer accounts have the
 * limit at once.
 *
 * Both dates are here and nowhere else, and the texts are built from them. The
 * exception ends by itself on the second date. To remove it after that, delete
 * this file and each line the type checkers then report (API, tests and
 * apps/web), and the sentence in docs/api-quickstart.md.
 *
 * No imports: apps/web reads this file too.
 */

/**
 * Accounts created before this have the notice period. It must not be earlier
 * than the deploy that starts the limit, or an account made in between would
 * get the limit without notice.
 */
export const LIMIT_LIVE_AT = "2026-12-27T00:00:00.000Z";

/** From here on the limit holds for every account; counting starts at zero. */
export const EARLIER_ACCOUNTS_LIMITED_FROM = "2027-02-01T00:00:00.000Z";

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** The one sentence the pricing page, the docs, OpenAPI and the wallet emails carry. */
export const NOTICE_SENTENCE =
  `For accounts created before ${day(LIMIT_LIVE_AT)}, the limit starts on ${day(EARLIER_ACCOUNTS_LIMITED_FROM)}; until then their calls to free tools are not counted or charged.`;

/** What such an account is told in `free_calls`. */
export const NOTICE_TO_ACCOUNT =
  `The monthly limit on free calls starts on ${day(EARLIER_ACCOUNTS_LIMITED_FROM)} for this account. Until then calls to free tools are not counted or charged.`;

export function inNoticePeriod(account: { createdAt: Date }, now: Date): boolean {
  return account.createdAt.getTime() < Date.parse(LIMIT_LIVE_AT)
    && now.getTime() < Date.parse(EARLIER_ACCOUNTS_LIMITED_FROM);
}
