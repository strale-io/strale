const TIME = String.raw`(?:about |another )?(?:an? |a few |\d+(?:\.\d+)? ?)?(?:seconds?|secs?|s|minutes?|mins?|hours?|days?|weeks?|months?)`;

/** Text that tells the caller to come back. A date weeks away ("resets on 1 February") is not that. */
const LATER = new RegExp(
  String.raw`\b(?:again|later|shortly|soon|retry|right now|for now|temporar\w*|tomorrow|tonight|resets? (?:at|in|every)|next (?:minute|hour|day)|in ${TIME}|(?:wait|try|back|available)(?: for| after| in)? ${TIME})\b`,
  "i",
);

/** Who failed, up to the second colon: a host the caller chose, or a source. `sanitizeFailureReason` rewrites the first word. */
const SUBJECT = /^(?:upstream|external service) unavailable: [^:]*: /i;
/** An address or a host name, which can spell any of these words. Every part is bounded, so that a long text costs little. */
const ADDRESS = /\b[a-z][a-z0-9+.-]{0,30}:\/\/\S+|(?:[\p{L}\p{N}_-]{1,63}\.){1,9}\p{L}[\p{L}\p{N}-]{1,62}/giu;

/** True when the text itself says that the same call can work later. The name of the site does not count. */
export function saysLater(text: string): boolean {
  return LATER.test(text.replace(SUBJECT, "").replace(ADDRESS, " "));
}

/** An outside source or site gave no answer, as `UpstreamUnavailableError` words it, before or after sanitizing. */
export function isUnavailableText(text: string): boolean {
  return /^(?:upstream|external service) unavailable: /i.test(text);
}
