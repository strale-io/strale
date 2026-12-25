/**
 * Writes the "Checked countries and years" limitation of the three holiday
 * tools' manifests from lib/verified-calendars.json, so the countries are typed
 * once. Run it after changing that file:
 *
 *   npx tsx scripts/holidays/write-checked-countries.ts
 *
 * verified-calendars.test.ts fails while a manifest says something else.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkedCountriesText } from "../../src/lib/verified-calendars.js";

const PARAGRAPH = /( {2}- title: Checked countries and years\n {4}text: >-\n)(?: {6}.*\n)+/;

function wrap(text: string, width = 114): string {
  const lines = [""];
  for (const word of text.split(" ")) {
    const last = lines.length - 1;
    if (lines[last] && lines[last].length + 1 + word.length > width) lines.push(word);
    else lines[last] += (lines[last] ? " " : "") + word;
  }
  return lines.map((line) => `      ${line}\n`).join("");
}

for (const slug of ["business-day-check", "holiday-calendar", "public-holiday-lookup"]) {
  const file = resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`);
  const yaml = readFileSync(file, "utf8");
  if (!PARAGRAPH.test(yaml)) throw new Error(`${file}: no "Checked countries and years" limitation`);
  writeFileSync(file, yaml.replace(PARAGRAPH, (_all, head: string) => head + wrap(checkedCountriesText(slug))));
}
