// The built home page: the questions a visitor reads are the ones search engines get, and the first
// port of the hero is there (a port whose tool or fields are missing is dropped without an error).
// Run: npm run test:built, after the build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const html = readFileSync(resolve(import.meta.dirname, "../dist/index.html"), "utf8");
const plain = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&#34;|&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").trim();

test("the visible questions and answers equal the structured data", () => {
  const visible = [...html.matchAll(/<summary[^>]*>(.*?)<\/summary>\s*<p[^>]*>(.*?)<\/p>/gs)].map((m) => [plain(m[1]), plain(m[2])]);
  const faq = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)]
    .map((m) => JSON.parse(m[1]) as { "@type": string; mainEntity: { name: string; acceptedAnswer: { text: string } }[] })
    .filter((j) => j["@type"] === "FAQPage");
  assert.equal(faq.length, 1);
  assert.equal(visible.length, 8);
  assert.deepEqual(faq[0].mainEntity.map((q) => [q.name, q.acceptedAnswer.text]), visible);
  assert.doesNotMatch(visible.flat().join(" "), /undefined|NaN|Infinity/);
});

test("the hero's company lookup is a UK public company while the Swedish register refuses our lookups", () => {
  const ports = JSON.parse(plain(html.match(/data-ports="([^"]*)"/)![1])) as { slug: string; input: unknown; out: unknown }[];
  assert.equal(ports.length, 6);
  assert.equal(ports[0].slug, "uk-company-data");
  assert.deepEqual(ports[0].input, { company_number: "00445790" });
  assert.deepEqual(ports[0].out, { company_name: "TESCO PLC", status: "active", incorporation_date: "1947-11-27" });
});
