/**
 * Pages a site sends with HTTP 200 in place of what was asked for: an anti-bot
 * check, a refusal, a request to turn on JavaScript, "page not found". Judged
 * from the page's own words, so only on short pages, where the notice is all
 * there is. English only.
 *
 * lib/site-access.ts stops at the challenges it can recognise in any page's
 * HTML; this is for a page whose text would otherwise be passed on as content.
 */
export type BlockPage = "bot_challenge" | "access_refused" | "too_little_text";

/** A page with more text than this has content of its own. */
const SHORT_CHARS = 600;
/** Notices that are never part of a page's own content may come with more words around them. */
const NOTICE_CHARS = 1500;

const BOT_NOTICE = /unusual (?:traffic|activity) (?:from|on) your|pardon our interruption|(?:review|check)(?:ing)? the security of your connection|checking if the site connection is secure/i;
// "If you are human, leave this field blank" belongs to an ordinary contact form.
const BOT_CHECK = /(?<!\bif )\byou(?:['’]re| are)(?: not)? (?:an? )?(?:real )?(?:human|robot|bot)\b|\bare you (?:an? )?(?:human|robot|bot)\b|\b(?:complete|solve|pass|enter) (?:the|this|a) (?:re)?captcha\b/i;
const REFUSAL_NOTICE = /\byou have been blocked\b/i;
const REFUSAL = /\byou (?:do not|don['’]t) have (?:permission|access) to (?:access|view|open)\b/i;
const REFUSAL_HEADING = /^\W*(?:(?:error|http)\W+)*(?:(?:401|403|429)\W*(?:$|forbidden|unauthori[sz]ed|access|too many|error)|access (?:to this (?:page|site|website) )?(?:is |has been )?denied|forbidden\W*$|unauthori[sz]ed\W*$|too many requests|request blocked)/i;
const NEEDS_JAVASCRIPT = /\b(?:enable|activate|turn on|switch on|allow|requires?|needs?) javascript\b|\bjavascript (?:(?:is|must be|needs to be|has to be|has been) )?(?:not (?:available|enabled|supported)|disabled|enabled|required|turned off)\b/i;
const NOT_FOUND_HEADING = /^\W*(?:(?:oops|sorry|error|http|the|this|that|requested|web)\W+)*(?:404(?:\W*(?:$|not|page|error|file)|\s*[-–—|:])|(?:page|file|url|content)\b.{0,40}?\b(?:not (?:be )?found|(?:cannot|can['’]t|couldn['’]t) be found|(?:does not|doesn['’]t) exist|no longer (?:exists|available))\b|not found\W*$)/i;

/** What a short page is in place of the page asked for, or null when it reads as a page of its own. */
export function blockPage(title: string | null, text: string): BlockPage | null {
  if (text.length > NOTICE_CHARS) return null;
  const headings = [(title ?? "").slice(0, 200), text.split("\n", 1)[0]!.slice(0, 200)];
  const words = `${headings[0]}\n${text}`;
  if (BOT_NOTICE.test(words)) return "bot_challenge";
  if (REFUSAL_NOTICE.test(words)) return "access_refused";
  if (text.length > SHORT_CHARS) return null;
  if (BOT_CHECK.test(words)) return "bot_challenge";
  if (REFUSAL.test(words) || headings.some(h => REFUSAL_HEADING.test(h))) return "access_refused";
  if (NEEDS_JAVASCRIPT.test(words) || headings.some(h => NOT_FOUND_HEADING.test(h))) return "too_little_text";
  return null;
}
