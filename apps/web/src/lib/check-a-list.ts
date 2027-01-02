// Pure logic behind /check-a-list: what the page says about a list, from the answers of
// /v1/lists (apps/api/src/routes/lists.ts). Browser script: src/scripts/check-a-list.ts.
import { centsToEur } from "./wallet.ts";

export type Check = "email" | "iban" | "website";

export interface List {
  id: string;
  check: Check | null;
  status: "quoted" | "running" | "stopped" | "done";
  stop_reason: string | null;
  waiting: { reason: string; until: string } | null;
  column: { name: string | null; number: number };
  rows: number;
  rows_to_check: number;
  /** Different values: what is checked. */
  checks: number;
  /** What is charged: one call per value, or one per group of up to `checks_per_call`. */
  calls: number;
  checks_per_call: number;
  /** Per call. */
  price_cents: number;
  /** Calls that the account's free monthly calls pay for. Not in the maximum. */
  free_calls: number;
  max_total_price_cents: number;
  checked: number;
  failed: number;
  left: number;
  charged_cents: number;
  created_at: string;
  deleted_after: string;
  file_url: string | null;
  // Only in the answer to an upload:
  columns?: string[];
  unlikely?: number;
}

export const NOUNS: Record<Check, { one: string; many: string }> = {
  email: { one: "email address", many: "email addresses" },
  iban: { one: "IBAN", many: "IBANs" },
  website: { one: "website", many: "websites" },
};

const n = (x: number) => x.toLocaleString("en-GB");
const things = (check: Check | null, count: number) => {
  const noun = check ? NOUNS[check] : { one: "value", many: "values" };
  return `${n(count)} ${count === 1 ? noun.one : noun.many}`;
};

const grouped = (l: List) => l.checks_per_call > 1;

/**
 * "500 IBANs × €0.05 = €25.00 at most", "500 email addresses, 5 groups × €0.15 = €0.75 at most",
 * "310 IBANs, 300 of them free, 10 × €0.05 = €0.50 at most" or "6 IBANs, all free = €0.00"
 */
export function quoteLine(l: List): string {
  const paid = l.calls - l.free_calls;
  if (paid === 0) return `${things(l.check, l.checks)}, all free = ${centsToEur(0)}`;
  const calls = l.free_calls ? `, ${n(l.free_calls)} of them free, ${n(paid)}`
    : grouped(l) ? `, ${n(l.calls)} ${l.calls === 1 ? "group" : "groups"}` : "";
  return `${things(l.check, l.checks)}${calls} × ${centsToEur(l.price_cents)} = ${centsToEur(l.max_total_price_cents)} at most`;
}

/** What is paid for and what is not. */
export function paidFor(l: List): string {
  if (l.calls === l.free_calls) return "You pay nothing for this list.";
  return grouped(l)
    ? `Email addresses are checked in groups of up to ${n(l.checks_per_call)}, and you pay per group. A group costs nothing if none of its addresses could be checked. You never pay more than the maximum above.`
    : "You pay for each answer, also when the answer is “not valid”. A row we cannot check costs nothing. You never pay more than the maximum above.";
}

/** What else a buyer should know before starting, one sentence each. */
export function quoteNotes(l: List): string[] {
  const notes: string[] = [];
  const empty = l.rows - l.rows_to_check; // empty, or longer than LIST_MAX_VALUE_CHARS
  if (empty > 0) notes.push(`${n(empty)} ${empty === 1 ? "row has" : "rows have"} no value to check in this column: the cell is empty or too long. ${empty === 1 ? "It is" : "They are"} not checked or charged.`);
  if (l.rows_to_check > l.checks) notes.push("Some values appear more than once. Each is checked once, and every row gets its answer.");
  if (l.unlikely) notes.push(`${things(l.check, l.unlikely).replace(/^(\S+) .*/, "$1")} of them ${l.unlikely === 1 ? "does" : "do"} not look like ${l.check === "iban" ? "an IBAN" : l.check === "website" ? "a website" : "an email address"}. They are checked like the rest.`);
  if (l.free_calls) {
    notes.push(`Your free calls this month cover ${l.free_calls === l.calls ? "the whole list" : `${n(l.free_calls)} of them`}. If you use them up elsewhere before the list is done, it stops and does not charge you more.`);
  }
  return notes;
}

const STOPPED: Record<string, string> = {
  stopped_by_you: "You stopped this list.",
  insufficient_balance: "Your balance ran out. Top up, then continue.",
  price_changed: "The price went up while the list was running, so it stopped. Upload the rest as a new list to see the new price.",
  free_calls_used_up: "Your free calls for this month ran out while the list was running, so it stopped. Upload the rest as a new list to see the price.",
  key_revoked: "The API key that started this list no longer works. Upload the file again with your new key.",
  key_total_cap_reached: "The API key that started this list has reached its total spending limit.",
  account_hourly_limit_too_low: "Your account's hourly spending limit is too low to pay for the next check. Raise the limit, then continue.",
  key_hourly_limit_too_low: "The API key that started this list has an hourly spending limit that is too low to pay for the next check. Raise that limit, then continue.",
  tool_unavailable: "This check is not available right now. Try again later.",
  account_closed: "The account is closed.",
  took_too_long: "The list took more than a day, so it stopped. You can continue it.",
};
/** Stops that the same button cannot undo. */
const FINAL = new Set(["price_changed", "free_calls_used_up", "key_revoked", "key_total_cap_reached", "account_closed"]);

export const canContinue = (l: List): boolean => l.status === "stopped" && l.left > 0 && !FINAL.has(l.stop_reason ?? "");

export interface Words { title: string; body: string }

export function statusWords(l: List): Words {
  const done = l.checked + l.failed;
  const charged = `Charged${l.status === "running" ? " so far" : ""}: ${centsToEur(l.charged_cents)}.`;
  // A group is paid for when any of its addresses could be checked, so there a failed one is not called free.
  const free = grouped(l) ? "" : ` and ${l.failed === 1 ? "was" : "were"} not charged`;
  const failed = l.failed ? ` ${n(l.failed)} could not be checked${free}.` : "";
  const progress = `${n(done)} of ${n(l.checks)} done.${failed} ${charged}`;
  if (l.status === "done") return { title: "Your file is ready", body: progress };
  if (l.status === "stopped") return { title: "Stopped", body: `${STOPPED[l.stop_reason ?? ""] ?? "This list stopped."} ${progress}` };
  if (l.waiting?.reason === "hourly_limit") return { title: "Paused", body: `Your spending limit for this hour is reached. The list continues by itself. ${progress}` };
  if (l.waiting?.reason === "tool_busy") return { title: "Paused", body: `The check is not answering right now. The list tries again by itself. ${progress}` };
  return { title: "Checking your list", body: progress };
}

const LABEL: Record<List["status"], string> = { quoted: "Not started", running: "Running", stopped: "Stopped", done: "Ready" };

/** One row under "Your lists". */
export function rowWords(l: List): { title: string; meta: string } {
  const day = new Date(l.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  // While it runs the charge grows, and only the card above this row follows it.
  const charged = l.status === "running" ? "" : ` · ${centsToEur(l.charged_cents)} charged`;
  return { title: things(l.check, l.checks), meta: `${LABEL[l.status]} · uploaded ${day}${charged}` };
}

export function deletedOn(l: List): string {
  return new Date(l.deleted_after).toLocaleDateString("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}

/** The name of the downloaded file: the uploaded one's, when this page still knows it. */
export function downloadName(l: List, uploadedAs?: string): string {
  const base = uploadedAs?.replace(/\.[^.]*$/, "").trim();
  return base ? `${base}-checked.csv` : `strale-${l.check ?? "checked"}-list-${l.created_at.slice(0, 10)}.csv`;
}
