// /check-a-list: kept out of menus and the sitemap, and what it says about a list. Run: npm test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CHECK_A_LIST_LIVE, LIST_MAX_ROWS } from "../src/lib/code-facts.ts";
import { EXCLUDED_PATHS, STATIC_PATHS } from "../src/lib/sitemap.ts";
import { canContinue, downloadName, paidFor, quoteLine, quoteNotes, rowWords, statusWords, type List } from "../src/lib/check-a-list.ts";

const web = resolve(import.meta.dirname, "..");
const list = (over: Partial<List> = {}): List => ({
  id: "x", check: "email", status: "quoted", stop_reason: null, waiting: null, column: { name: "Email", number: 2 },
  rows: 500, rows_to_check: 500, checks: 500, calls: 500, checks_per_call: 1, price_cents: 3, free_calls: 0, max_total_price_cents: 1500, checked: 0, failed: 0, left: 500,
  charged_cents: 0, created_at: "2027-01-01T10:00:00.000Z", deleted_after: "2027-01-08T10:00:00.000Z", file_url: null, ...over,
});

const groups = (over: Partial<List> = {}) => list({ calls: 5, checks_per_call: 100, price_cents: 15, max_total_price_cents: 75, ...over });

test("the page is switched on, outside src/pages, in no menu and no sitemap", () => {
  assert.equal(CHECK_A_LIST_LIVE, true);
  assert.ok(existsSync(resolve(web, "src/switched-off/check-a-list.astro")));
  assert.equal(existsSync(resolve(web, "src/pages/check-a-list.astro")), false);
  assert.ok(EXCLUDED_PATHS.includes("/check-a-list"));
  assert.ok(!STATIC_PATHS.includes("/check-a-list"));
  for (const f of ["Header", "Footer", "DocsNav"]) assert.doesNotMatch(readFileSync(resolve(web, `src/components/${f}.astro`), "utf8"), /check-a-list/);
  assert.match(readFileSync(resolve(web, "src/switched-off/check-a-list.astro"), "utf8"), /<Base [^>]*\bnoindex>/);
  assert.equal(LIST_MAX_ROWS, 1000);
});

test("the price line multiplies what is charged, not the rows", () => {
  assert.equal(quoteLine(list()), "500 email addresses × €0.03 = €15.00 at most");
  assert.equal(quoteLine(list({ check: "iban", checks: 1, calls: 1, price_cents: 5, max_total_price_cents: 5 })), "1 IBAN × €0.05 = €0.05 at most");
  assert.equal(quoteLine(groups()), "500 email addresses, 5 groups × €0.15 = €0.75 at most");
  assert.equal(quoteLine(groups({ checks: 5, calls: 1, max_total_price_cents: 15 })), "5 email addresses, 1 group × €0.15 = €0.15 at most");
  assert.equal(quoteLine(list({ free_calls: 300, max_total_price_cents: 600 })), "500 email addresses, 300 of them free, 200 × €0.03 = €6.00 at most");
  assert.equal(quoteLine(list({ free_calls: 500, max_total_price_cents: 0 })), "500 email addresses, all free = €0.00");
});

test("the notes say what is skipped, merged, odd and free, and nothing when there is nothing", () => {
  assert.deepEqual(quoteNotes(list()), []);
  assert.deepEqual(quoteNotes(list({ rows: 503, rows_to_check: 502, checks: 500, unlikely: 1, free_calls: 10 })), [
    "1 row has no value to check in this column: the cell is empty or too long. It is not checked or charged.",
    "Some values appear more than once. Each is checked once, and every row gets its answer.",
    "1 of them does not look like an email address. They are checked like the rest.",
    "Your free calls this month cover 10 of them. If you use them up elsewhere before the list is done, it stops and does not charge you more.",
  ]);
  assert.deepEqual(quoteNotes(list({ free_calls: 500 })), ["Your free calls this month cover the whole list. If you use them up elsewhere before the list is done, it stops and does not charge you more."]);
});

test("every state has its own words, and failures are said to be free", () => {
  assert.deepEqual(statusWords(list({ status: "done", checked: 498, failed: 2, left: 0, charged_cents: 1494 })),
    { title: "Your file is ready", body: "500 of 500 done. 2 could not be checked and were not charged. Charged: €14.94." });
  assert.deepEqual(statusWords(list({ status: "running", checked: 120, charged_cents: 360 })),
    { title: "Checking your list", body: "120 of 500 done. Charged so far: €3.60." });
  assert.equal(statusWords(list({ status: "running", waiting: { reason: "hourly_limit", until: "" } })).title, "Paused");
  assert.match(statusWords(list({ status: "stopped", stop_reason: "insufficient_balance" })).body, /^Your balance ran out\. Top up, then continue\./);
  assert.match(statusWords(list({ status: "stopped", stop_reason: "account_hourly_limit_too_low" })).body, /^Your account's hourly spending limit is too low .+ Raise the limit, then continue\./);
  assert.match(statusWords(list({ status: "stopped", stop_reason: "key_hourly_limit_too_low" })).body, /^The API key that started this list has an hourly spending limit that is too low /);
  assert.match(statusWords(list({ status: "stopped", stop_reason: "a_new_reason" })).body, /^This list stopped\./);
});

test("an address that could not be checked is called free only where each answer is paid for", () => {
  assert.match(paidFor(list()), /A row we cannot check costs nothing\./);
  assert.match(paidFor(groups()), /in groups of up to 100, and you pay per group\. A group costs nothing if none of its addresses could be checked\./);
  assert.equal(paidFor(list({ free_calls: 500 })), "You pay nothing for this list.");
  assert.equal(statusWords(groups({ status: "done", checked: 499, failed: 1, left: 0, charged_cents: 75 })).body, "500 of 500 done. 1 could not be checked. Charged: €0.75.");
});

test("a list continues only where continuing can work", () => {
  assert.equal(canContinue(list({ status: "stopped", stop_reason: "stopped_by_you" })), true);
  assert.equal(canContinue(list({ status: "stopped", stop_reason: "account_hourly_limit_too_low" })), true);
  assert.equal(canContinue(list({ status: "stopped", stop_reason: "price_changed" })), false);
  assert.equal(canContinue(list({ status: "stopped", stop_reason: "free_calls_used_up" })), false);
  assert.equal(canContinue(list({ status: "stopped", stop_reason: "stopped_by_you", left: 0 })), false);
  assert.equal(canContinue(list({ status: "done" })), false);
});

test("the download is named after the file it came from", () => {
  assert.equal(downloadName(list(), "Kunder 2027.csv"), "Kunder 2027-checked.csv");
  assert.equal(downloadName(list()), "strale-email-list-2027-01-01.csv");
  assert.match(rowWords(list({ status: "done", charged_cents: 1494 })).meta, /^Ready · uploaded .+ · €14\.94 charged$/);
  assert.match(rowWords(list({ status: "running", charged_cents: 3 })).meta, /^Running · uploaded [^·]+$/);
});
