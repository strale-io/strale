// /platforms: the list equals the decisions in apps/api/src/lib/platform-resale.data.json, and the
// paragraph it quotes is the one in the Terms. Run: npm test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { LISTED_REASONS, LIST_DATE, platformExceptions } from "../src/lib/platforms.ts";
import { knownTools } from "../src/lib/off-sale.ts";

const repo = resolve(import.meta.dirname, "../../..");
const decisions = JSON.parse(readFileSync(resolve(repo, "apps/api/src/lib/platform-resale.data.json"), "utf8")) as { as_of: string; tools: Record<string, string> };

const APPROVED = "Offering Strale in your product. You may offer Strale's tools to your own customers inside your product, and set your own price. Say that the tools come from Strale, keep your API key private, and leave out the tools on our exceptions list. You are responsible for your customers' use under these terms. We may ask you to stop offering a tool, for example if its data source objects. If you already offered Strale's tools in your product before this paragraph was added, its conditions apply to you only after we have emailed you at least 30 days ahead.";

test("the page lists exactly the tools the data leaves out, each under its own reason", () => {
  const onSale = knownTools(repo).map((slug) => ({ slug, name: slug }));
  const shown = platformExceptions(onSale).flatMap((g) => g.tools.map((t) => `${t.slug}: ${g.reason}`)).sort();
  const expected = Object.entries(decisions.tools)
    .filter(([, d]) => d === "limited" || d === "checking")
    .map(([slug, d]) => `${slug}: ${LISTED_REASONS[d as "limited" | "checking"]}`).sort();
  // A tool taken out of service has a manifest and no decision, so it would be listed if it were on sale.
  assert.deepEqual(shown.filter((row) => row.split(":")[0] in decisions.tools), expected);
  assert.ok(expected.length > 0);
});

test("a tool without a decision is listed, one that is not on sale is not", () => {
  const names = (tools: { slug: string; name: string }[]) => platformExceptions(tools).flatMap((g) => g.tools.map((t) => t.slug));
  assert.deepEqual(names([{ slug: "no-such-tool", name: "New" }]), ["no-such-tool"]);
  assert.deepEqual(names([{ slug: "iban-validate", name: "IBAN" }]), []);
  assert.deepEqual(names([{ slug: "google-search", name: "Google Search" }]), ["google-search"]);
});

test("the list carries the date of its data", () => {
  assert.equal(new Date(`${LIST_DATE} UTC`).toISOString().slice(0, 10), decisions.as_of);
});

test("the Terms and the page carry the approved paragraph word for word, and the ban on reselling stays", () => {
  const paragraph = (file: string) => {
    const html = readFileSync(resolve(repo, "apps/web/src/pages", file), "utf8");
    const m = html.match(/<p[^>]*>\s*<strong>Offering Strale in your product\.<\/strong>[\s\S]*?<\/p>/);
    assert.ok(m, `${file} has the paragraph`);
    return m[0].replace(/\{" "\}/g, " ").replace(/<[^>]+>/g, "").replace(/&rsquo;/g, "'").replace(/\s+/g, " ").trim();
  };
  assert.equal(paragraph("terms.astro"), APPROVED);
  assert.equal(paragraph("platforms.astro"), APPROVED);
  const terms = readFileSync(resolve(repo, "apps/web/src/pages/terms.astro"), "utf8");
  assert.match(terms, /<li>resell the Service as your own or build a competing product whose primary purpose is to mirror Strale&rsquo;s capability catalog;<\/li>/);
  assert.match(terms, /<a href="\/platforms#exceptions">our exceptions list<\/a>/);
});
