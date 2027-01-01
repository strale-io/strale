/**
 * For reports whose output anyone can read (workflow logs, issues) about pages
 * that not everyone can: stand-ins for the text of those pages.
 */
import { createHash } from "node:crypto";

/** Stands in for a title or name: the same text always gives the same key. */
export function titleKey(title) {
  return createHash("sha256").update((title ?? "").trim().toLowerCase()).digest("hex").slice(0, 10);
}

/** An error's text can quote what it was reading, so only its type and HTTP status are shown. */
export function describeError(err) {
  const status = /\b[45]\d\d\b/.exec(err instanceof Error ? err.message : "")?.[0];
  return `${err instanceof Error ? err.name : typeof err}${status ? ` (HTTP ${status})` : ""}`;
}

/** A Notion address carries the page's title before its id, so only the id is shown. */
export function pageId(url) {
  return /([0-9a-f]{32})(?:[?#].*)?$/i.exec((url ?? "").replaceAll("-", ""))?.[1] ?? "no page id";
}
