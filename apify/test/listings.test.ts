/** What each tool shows in the store, and what is packed into it. */
import { Ajv } from "ajv";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildTool, toolNames } from "../scripts/build.mjs";
import { allowed, packages } from "../scripts/licences.mjs";
import { APIFY_ROOT } from "../scripts/swaps.mjs";
import { FAILURES } from "../core/failures.js";
import type { Tool } from "../core/tool.js";

interface Field { type: string | string[]; title?: string; description?: string; enum?: unknown[]; prefill?: unknown; default?: unknown; maxItems?: number; properties?: Record<string, Field> }

const file = (name: string, path: string) => readFileSync(join(APIFY_ROOT, "tools", name, path), "utf8");
const json = (name: string, path: string) => JSON.parse(file(name, path));
const steps = readFileSync(join(APIFY_ROOT, "PUBLISHING.md"), "utf8");
const out = mkdtempSync(join(tmpdir(), "apify-"));
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe.each(toolNames())("%s", (name) => {
  const actor = json(name, ".actor/actor.json");
  const input = json(name, ".actor/input_schema.json") as { title: string; properties: Record<string, Field>; required: string[] };
  const dataset = json(name, ".actor/dataset_schema.json") as { fields: Field; views: Record<string, { title: string; transformation: { fields: string[] } }> };
  const output = json(name, ".actor/output_schema.json");
  const listing = json(name, "listing.json");
  const readme = file(name, "README.md");

  it("keeps the store's lengths", () => {
    expect(actor.name).toBe(name);
    expect(actor.title.length, "title").toBeGreaterThanOrEqual(40);
    expect(actor.title.length, "title").toBeLessThanOrEqual(50);
    expect(actor.description.length, "description").toBeLessThanOrEqual(300);
    expect(listing.seoTitle.length, "seoTitle").toBeGreaterThanOrEqual(40);
    expect(listing.seoTitle.length, "seoTitle").toBeLessThanOrEqual(50);
    expect(listing.seoDescription.length, "seoDescription").toBeGreaterThanOrEqual(145);
    expect(listing.seoDescription.length, "seoDescription").toBeLessThanOrEqual(155);
    expect(readme.split(/\s+/).length, "README words").toBeGreaterThan(300);
  });

  it("has its texts in the steps for publishing, as they are in its files", () => {
    const part = steps.split(/^### /m).find((text) => text.startsWith("Tool ") && text.split("\n")[0]!.endsWith(`: ${name}`)) ?? "";
    for (const text of [
      `| \`${name}\` |`, `#main:apify/tools/${name}\``, `\`${listing.defaultRunTimeoutSecs}\` seconds`,
      `| ${listing.seoTitle} |`, `| ${listing.seoDescription} |`, `| ${listing.categories.join(", ")} |`,
    ]) expect(part).toContain(text);
  });

  it("promotes nothing outside the store and names no price", () => {
    const texts = [readme, ...[actor, input, dataset, output, listing].map((part) => JSON.stringify(part))].join("\n");
    // The one mention allowed is the name a site's robots.txt can use.
    expect(texts.replaceAll("`StraleBot`", "")).not.toMatch(/strale/i);
    expect(texts).not.toMatch(/[$€£]\s?\d|\d\s?(?:USD|EUR|dollars?|euros?|cents?)\b/i);
    const hosts = [...texts.matchAll(/https?:\/\/([^/\s"'`)\]\\]+)/g)].map(([, host]) => host!);
    expect(hosts.filter((host) => !/(?:^|\.)example(?:\.com)?$|^www\.iana\.org$/.test(host))).toEqual([]);
  });

  it("has a README with the headings the store shows, a worked example and the charging rule", () => {
    expect(readme).not.toMatch(/^#(?:\s|#{3,}\s)/m);
    for (const heading of [/^## What is /m, /^## What can it do\?/m, /^## How to /m, /^## Input$/m, /^## Output$/m, /^## How much does it cost/m, /^## FAQ$/m]) expect(readme).toMatch(heading);
    expect(readme).toMatch(/not charged/);
    const [asked, row] = [...readme.matchAll(/```json\n([\s\S]*?)```/g)].map(([, text]) => JSON.parse(text!));
    expect(Object.keys(asked).filter((key) => !input.properties[key])).toEqual([]);
    expect(Object.keys(row).filter((key) => !dataset.fields.properties![key])).toEqual([]);
    const ajv = new Ajv({ strict: false });
    expect(ajv.validate(dataset.fields, row), ajv.errorsText()).toBe(true);
    for (const key of Object.keys(input.properties)) expect(readme).toContain(`\`${key}\``);
  });

  it("has a form that says what the tool takes, and that works as it is first shown", async () => {
    const tool = (await import(`../tools/${name}/tool.ts`)).default as Tool;
    expect(tool.name).toBe(name);
    expect(input.properties.urls!.maxItems).toBe(tool.maxAddresses);
    expect(readme).toContain(`up to ${tool.maxAddresses.toLocaleString("en-US")}`);
    for (const key of input.required) expect(input.properties[key]!.prefill, key).toBeDefined();
    const first = Object.fromEntries(Object.entries(input.properties).map(([key, field]) => [key, field.prefill ?? field.default]));
    expect(() => tool.options(first)).not.toThrow();
    expect(tool.options(first)).toEqual(tool.options({}));
    for (const [key, field] of Object.entries(input.properties)) {
      for (const value of field.enum ?? []) expect(() => tool.options({ [key]: value })).not.toThrow();
    }
  });

  it("describes every column, and its table shows only columns that exist", () => {
    const columns = dataset.fields.properties!;
    for (const [key, field] of Object.entries(columns)) expect(field.title && field.description, key).toBeTruthy();
    for (const view of Object.values(dataset.views)) expect(view.transformation.fields.filter((key) => !columns[key])).toEqual([]);
    for (const key of ["input_url", "status", "error_code", "error_message", "checked_at", "duration_ms"]) expect(columns[key], key).toBeDefined();
    const codes = columns.error_code!.enum;
    if (codes) expect(Object.keys(FAILURES).filter((code) => !codes.includes(code))).toEqual([]);
  });

  it("holds no database, login or payment code of the API, and no key", async () => {
    // buildTool itself stops on a file from the list in swaps.mjs.
    const { files, packages: used } = await buildTool(name, join(out, name));
    expect(files.filter((path) => !/^(?:apify|apps\/api\/src\/(?:lib|capabilities))\/|\.ts$/.test(path))).toEqual([]);
    expect(used.filter((dependency) => /drizzle|postgres|stripe|hono|anthropic|pino|viem/.test(dependency))).toEqual([]);
    const code = readFileSync(join(out, name, "main.js"), "utf8");
    expect(code.match(/api\.strale\.io|DATABASE_URL|STRIPE_|ANTHROPIC_|BROWSERLESS_(?:URL|API_KEY)|_SECRET\b/)).toBeNull();
  });
});

describe("npm packages", () => {
  it("all have a licence that allows this use", () => {
    expect(packages().filter(({ license }) => !allowed(license))).toEqual([]);
    expect([allowed("GPL-3.0"), allowed("LGPL-3.0-or-later"), allowed("unknown"), allowed("(MIT OR GPL-3.0)"), allowed("MIT AND GPL-2.0")]).toEqual([false, false, false, true, false]);
  });
});
