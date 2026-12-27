import { inputRefusal } from "./capability-refusal.js";
import { OWN_AI_ACCOUNT_RE } from "./transaction-failure-taxonomy.js";

/**
 * The model's API answers HTTP 400 for a document it cannot read: a web page
 * or login page served where a PDF was expected, a damaged or password
 * protected file, or one with too many pages or too much text. Every one is
 * about the file that was sent, so it is refused as input with what to change.
 * Any other 400 (our account out of money, a request we built wrongly) is
 * ours and returns null: the taxonomy and the alert read those from the raw
 * error.
 */
export function unreadablePdfRefusal(err: unknown, field: "url" | "base64"): Error | null {
  const { status, message = "" } = (err ?? {}) as { status?: unknown; message?: string };
  if (status !== 400 || OWN_AI_ACCOUNT_RE.test(message)) return null;
  const send = field === "url" ? "Send 'url' as the direct link to" : "Send 'base64' as";
  const pages = /maximum of (\d{1,5}) PDF pages/i.exec(message)?.[1];
  if (pages) {
    return inputRefusal(`'${field}' must be a PDF of at most ${pages} pages.`, field, `${send} a PDF with fewer pages, for example only the part you need.`);
  }
  if (/prompt is too long/i.test(message)) {
    return inputRefusal(`'${field}' must be a PDF with less text; this one is too long to read in one call.`, field, `${send} a shorter PDF, for example only the pages you need, and keep 'extract' to a few sentences.`);
  }
  if (/password protected/i.test(message)) {
    return inputRefusal(`'${field}' must be a PDF without a password.`, field, `${send} a copy of the PDF that opens without a password.`);
  }
  if (/PDF specified was not valid|could not process PDF/i.test(message)) {
    return inputRefusal(
      `'${field}' must be a readable PDF file.`,
      field,
      field === "url"
        ? "Send 'url' as the direct link to the PDF file itself, not to a page that shows it or asks for a login, and check that it opens in a PDF reader."
        : "Send 'base64' as a whole, undamaged PDF file, base64-encoded, and check that it opens in a PDF reader.",
    );
  }
  return null;
}
