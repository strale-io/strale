// A price increase is on the pricing page at least 14 days before it starts (DEC-20270101-A, number 6).
// Run: npm run price-changes:check in the root, as the gates job in ci.yml does. Needs origin/main, to know which rows are already posted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { lateChanges, PRICE_CHANGES, type PriceChange } from "../src/content/price-changes.ts";

const root = resolve(import.meta.dirname, "../../..");
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

test("every price change that is new on this branch starts at least 14 days from today", async (t) => {
  const base = git("merge-base", "origin/main", "HEAD").trim();
  const dir = mkdtempSync(join(tmpdir(), "price-changes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "on-main.ts");
  writeFileSync(file, git("show", `${base}:apps/web/src/content/price-changes.ts`));
  const onMain = (await import(pathToFileURL(file).href)).PRICE_CHANGES as PriceChange[];
  assert.ok(Array.isArray(onMain));
  assert.deepEqual(lateChanges(PRICE_CHANGES, onMain, new Date()), []);
});

const TODAY = new Date("2027-01-10T22:30:00Z");
const change = (from: string, text = "from €0.05 to €0.10 a call", name = "A tool"): PriceChange => ({ from, lines: [{ name, text }] });
const late = (next: PriceChange[], onMain: PriceChange[] = []) => lateChanges(next, onMain, TODAY).length;

test("a new row needs 14 days", () => {
  assert.equal(late([change("24 January 2027")]), 0);
  assert.equal(late([change("23 January 2027")]), 1);
  assert.equal(late([change("10 January 2027")]), 1);
});

test("a row already on main keeps its date, and may be reworded", () => {
  const posted = [change("12 January 2027")];
  assert.equal(late(posted, posted), 0);
  assert.equal(late([change("12 January 2027", "€0.05 today, €0.10 after that")], posted), 0);
});

test("a changed date, amount or tool counts as new", () => {
  const posted = [change("1 February 2027")];
  assert.equal(late([change("12 January 2027")], posted), 1);
  assert.equal(late([change("12 January 2027", "from €0.05 to €0.20 a call")], [change("12 January 2027")]), 1);
  assert.equal(late([change("12 January 2027", undefined, "Another tool")], [change("12 January 2027")]), 1);
});

test("a date nobody can read is refused", () => {
  for (const from of ["soon", "2027-03-01", "31 February 2027", "1 Mars 2027", "", "March 2027"]) assert.equal(late([change(from)]), 1, from);
});
