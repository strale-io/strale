/**
 * package.json ranges: OSV.dev is asked about a real version, or the
 * dependency is marked unchecked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CapabilityExecutor } from "./index.js";

let fetchMock: ReturnType<typeof vi.fn>;
/** OSV queries sent, as name@version. */
let sent: string[];
/** name@version pairs that OSV answers with one advisory. */
let advisories: Record<string, string>;

const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
const LATEST = "9.9.9";

beforeEach(() => {
  sent = [];
  advisories = {};
  fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/v1/querybatch")) {
      const { queries } = JSON.parse(String(init?.body)) as { queries: Array<{ package: { name: string }; version: string }> };
      sent = queries.map((q) => `${q.package.name}@${q.version}`);
      return json({ results: sent.map((key) => (advisories[key] ? { vulns: [{ id: advisories[key] }] } : {})) });
    }
    const advisory = /\/v1\/vulns\/(.+)$/.exec(url);
    if (advisory) return json({ id: advisory[1] });
    if (url.startsWith("https://registry.npmjs.org/")) return json({ "dist-tags": { latest: LATEST } });
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function audit(dependencies: Record<string, string>) {
  vi.resetModules();
  const index = await import("./index.js");
  await import("./dependency-audit.js");
  const exec = index.getDirectExecutor("dependency-audit") as CapabilityExecutor;
  const { output } = await exec({ package_json: JSON.stringify({ dependencies }) });
  return output as { dependencies: Array<Record<string, unknown>>; summary: Record<string, number>; outdated_count: number };
}

describe("a plain version or a single operator", () => {
  it.each(["4.18.0", "^4.18.0", "~4.18.0", ">=4.18.0", "=4.18.0"])("sends the version of %s and adds no constraint", async (range) => {
    const out = await audit({ express: range });
    expect(sent).toEqual(["express@4.18.0"]);
    expect(out.dependencies[0]).toMatchObject({ name: "express", current_version: "4.18.0", is_outdated: true });
    expect(out.dependencies[0]).not.toHaveProperty("declared_constraint");
    expect(out.dependencies[0]).not.toHaveProperty("checked");
  });
});

describe("a longer range is checked at its lower bound", () => {
  it.each([
    [">=2.0.0 <3.0.0", "2.0.0"],
    ["<3.0.0 >=2.0.0", "2.0.0"],
    [">= 2.0.0", "2.0.0"],
    ["2.0.0 - 3.0.0", "2.0.0"],
    ["^1.2.0 || ^2.0.0", "1.2.0"],
    ["^10.0.0 || ^9.1.0", "9.1.0"],
    ["1.x", "1.0.0"],
    ["1.2.*", "1.2.0"],
    ["^4", "4.0.0"],
    ["v1.2.3", "1.2.3"],
    ["^1.0.0-beta.1", "1.0.0-beta.1"],
  ])("for %s", async (range, floor) => {
    advisories = { [`widget@${floor}`]: "GHSA-floor" };
    const out = await audit({ widget: range });
    expect(sent).toEqual([`widget@${floor}`]);
    expect(out.dependencies[0]).toMatchObject({ current_version: floor, vulnerability_count: 1 });
  });

  it("reports the range as written when it is more than one version", async () => {
    const out = await audit({ widget: ">=2.0.0 <3.0.0" });
    expect(out.dependencies[0]).toMatchObject({ declared_constraint: ">=2.0.0 <3.0.0" });
  });
});

describe("an alias is checked as the package it installs", () => {
  it.each([
    ["npm:other@1.2.3", "other"],
    ["npm:@acme/other@^1.2.3", "@acme/other"],
  ])("%s", async (range, target) => {
    advisories = { [`${target}@1.2.3`]: "GHSA-alias" };
    const out = await audit({ widget: range });
    expect(sent).toEqual([`${target}@1.2.3`]);
    expect(fetchMock.mock.calls[0][0]).toBe(`https://registry.npmjs.org/${target}`);
    expect(out.dependencies[0]).toMatchObject({ name: "widget", current_version: "1.2.3", declared_constraint: range, vulnerability_count: 1 });
  });
});

describe("a declaration with no version is unchecked", () => {
  it.each([
    "*",
    "x",
    "latest",
    "git+https://user:secret@example.test/acme/widget.git#v1.0.0",
    "https://example.test/widget-1.0.0.tgz?token=secret",
    "github:acme/widget",
    "acme/widget",
    "file:../widget",
    "workspace:*",
    "workspace:^1.2.3",
    "npm:other",
  ])("%s", async (range) => {
    const out = await audit({ widget: range, express: "^4.18.0" });
    expect(sent).toEqual(["express@4.18.0"]);
    expect(out.dependencies[0]).toMatchObject({ name: "widget", current_version: null, is_outdated: false, checked: false });
    expect(out.dependencies[0]).toHaveProperty("declared_constraint");
    expect(JSON.stringify(out)).not.toContain("secret");
    expect(out.summary).toMatchObject({ unchecked: 1, up_to_date: 0, outdated: 1 });
  });
});
