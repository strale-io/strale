/**
 * Runs apps/api/scripts/check-vendor-roster-drift.ts as the weekly workflow
 * does, with Notion replaced by made-up pages, and reads everything it prints.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { pageId, titleKey } from "./public-log.mjs";

const API = join(import.meta.dirname, "../apps/api");
const VENDOR = "Madeup Widgets";
const DECISION = "Stop buying from Madeup Widgets after the quarrel";
const ROW_ID = "1a".repeat(16);
const DECISION_ID = "2b".repeat(16);

const title = (text) => ({ type: "title", title: [{ plain_text: text }] });
const date = (start) => ({ type: "date", date: { start } });
const roster = [{
  url: `https://www.notion.so/Madeup-Widgets-${ROW_ID}`,
  properties: { Vendor: title(VENDOR), Status: { type: "select", select: { name: "Active" } }, "Last evaluated": date("2026-01-01") },
}];
const decisions = [{
  url: `https://www.notion.so/Stop-buying-from-Madeup-Widgets-${DECISION_ID}`,
  properties: { Decision: title(DECISION), Date: date("2026-02-01") },
}];

/** The script's exit code and everything it printed, with `body` run in place of each Notion request. */
function run(body) {
  const dir = mkdtempSync(join(tmpdir(), "roster-drift-"));
  try {
    const stub = join(dir, "stub.mjs");
    writeFileSync(stub, `const roster = ${JSON.stringify(roster)}, decisions = ${JSON.stringify(decisions)};\nglobalThis.fetch = async (url) => { ${body} };\n`);
    const result = spawnSync(process.execPath, ["--import", "tsx", "--import", pathToFileURL(stub).href, "scripts/check-vendor-roster-drift.ts", "--strict"], {
      cwd: API,
      encoding: "utf8",
      env: { NOTION_TOKEN: "made-up", TMPDIR: dir },
    });
    return { code: result.status, output: result.stdout + result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const assertNoNames = (output) => assert.doesNotMatch(output, /madeup|quarrel|stop.buying/i);

test("a drift finding names its pages by id only", () => {
  const { code, output } = run(`return Response.json({ results: url.includes("af5a164b") ? roster : decisions });`);
  assert.equal(code, 1, output);
  assert.match(output, /1 potential drift case/);
  assert.ok(output.includes(ROW_ID) && output.includes(DECISION_ID), output);
  assert.ok(output.includes(titleKey(VENDOR)), "the register comparison lists the vendor by its key");
  assertNoNames(output);
});

test("a Notion error shows its status, not its text", () => {
  const { code, output } = run(`return new Response("no access to ${DECISION}", { status: 404 });`);
  assert.equal(code, 2, output);
  assert.match(output, /Error \(HTTP 404\)/);
  assertNoNames(output);
});

test("pageId leaves the title in the address out", () => {
  assert.equal(pageId(roster[0].url), ROW_ID);
  assert.equal(pageId(`https://www.notion.so/${ROW_ID}?pvs=4`), ROW_ID);
  assert.equal(pageId("https://www.notion.so/Madeup-Widgets"), "no page id");
  assert.equal(pageId(undefined), "no page id");
});
