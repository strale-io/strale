/**
 * requirements.txt lines, read as far as PEP 508/440 and pip's file format
 * require. `==` or `===` without a wildcard gives an exact version; a range
 * with a lower bound is checked at that bound.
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
    if (/^https:\/\/pypi\.org\/pypi\/[A-Za-z0-9._-]+\/json$/.test(url)) return json({ info: { version: LATEST } });
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function audit(requirements_txt: string) {
  vi.resetModules();
  const index = await import("./index.js");
  await import("./dependency-audit.js");
  const exec = index.getDirectExecutor("dependency-audit") as CapabilityExecutor;
  const { output } = await exec({ requirements_txt });
  return output as { dependencies: Array<Record<string, unknown>>; summary: Record<string, number>; declared_dependencies: number; outdated_count: number };
}

describe("an exact pin is read as that version", () => {
  it.each([
    ["a trailing comment", "requests==2.31.0  # pinned"],
    ["extras", "requests[security]==2.31.0"],
    ["spaces and extras", "requests [security, socks] == 2.31.0"],
    ["an environment marker", 'requests==2.31.0 ; python_version<"3.9"'],
    ["a marker without spaces", 'requests==2.31.0;python_version<"3.9"'],
    ["a hash option", "requests==2.31.0 --hash=sha256:0000"],
    ["a continued line with hashes", "requests==2.31.0 \\\n    --hash=sha256:0000 \\\n    --hash=sha256:1111"],
    ["a continued specifier", "requests== \\\r\n2.31.0"],
    ["arbitrary equality", "requests===2.31.0"],
    ["a single equals sign", "requests=2.31.0"],
    ["an extra exclusion", "requests==2.31.0,!=2.30.0"],
    ["parentheses", "requests (==2.31.0)"],
  ])("with %s", async (_label, line) => {
    const out = await audit(line);
    expect(sent).toEqual(["requests@2.31.0"]);
    expect(out.declared_dependencies).toBe(1);
    expect(out.dependencies[0]).toMatchObject({ name: "requests", current_version: "2.31.0", checked_version: "2.31.0", version_source: "declared", is_outdated: true });
    expect(out.dependencies[0]).not.toHaveProperty("declared_constraint");
  });
});

describe("a range with a lower bound is checked at that bound", () => {
  it.each([
    ["requests>=2.0,<3", "2.0", ">=2.0,<3"],
    ["requests>=2.0", "2.0", ">=2.0"],
    ["requests<3,>=2.0", "2.0", "<3,>=2.0"],
    ["requests~=2.31", "2.31", "~=2.31"],
    ["requests>=2.0,>=2.10", "2.10", ">=2.0,>=2.10"],
    ['requests[socks]>=2.0 ; python_version<"3.9"', "2.0", ">=2.0"],
    ["requests (>=2.0, <3)", "2.0", ">=2.0, <3"],
    ["requests<=2.31.0", "2.31.0", "<=2.31.0"],
  ])("for %s", async (line, floor, constraint) => {
    advisories = { [`requests@${floor}`]: "GHSA-floor" };
    const out = await audit(line);
    expect(sent).toEqual([`requests@${floor}`]);
    expect(out.dependencies[0]).toMatchObject({
      name: "requests",
      current_version: floor,
      checked_version: floor,
      version_source: "declared",
      is_outdated: true,
      declared_constraint: constraint,
      vulnerability_count: 1,
    });
    expect(out.outdated_count).toBe(1);
  });
});

describe("a written bound without a floor is the version checked", () => {
  it.each([
    ["django<3", "3", "<3"],
    ["urllib3<2  # keep below 2", "2", "<2"],
    ["django>1.11", "1.11", ">1.11"],
    ["django==4.2.*", "4.2", "==4.2.*"],
    ["requests==2.*", "2", "==2.*"],
    ["requests>=2.*", "2", ">=2.*"],
    ["requests>2.0", "2.0", ">2.0"],
    ["requests<3,<2.5", "2.5", "<3,<2.5"],
    ["requests<3,<=2.4", "2.4", "<3,<=2.4"],
    ["requests<3,>1.0", "1.0", "<3,>1.0"],
    ["requests==4.2.*,>=4.2.3", "4.2.3", "==4.2.*,>=4.2.3"],
    ["requests>1.0,~=2.1", "2.1", ">1.0,~=2.1"],
  ])("for %s", async (line, version, constraint) => {
    const name = line.match(/^[a-z0-9]+/)![0];
    advisories = { [`${name}@${version}`]: "GHSA-bound" };
    const out = await audit(line);
    expect(sent).toEqual([`${name}@${version}`]);
    expect(out.dependencies[0]).toMatchObject({ current_version: version, checked_version: version, version_source: "declared", declared_constraint: constraint, vulnerability_count: 1 });
  });

  it("reads a conda pin with a build string as that version", async () => {
    const out = await audit("numpy=1.21.0=py39h");
    expect(sent).toEqual(["numpy@1.21.0"]);
    expect(out.dependencies[0]).toMatchObject({ current_version: "1.21.0", version_source: "declared" });
    expect(out.dependencies[0]).not.toHaveProperty("declared_constraint");
  });

  it("reads a 1 MB run of bounds without stalling", async () => {
    const started = Date.now();
    await audit(`requests${"<3,".repeat(350_000)}<2`);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(sent).toEqual(["requests@2"]);
  });
});

describe("a declaration with no written bound is checked at the latest version", () => {
  it.each([
    ["requests!=2.31.0", "!=2.31.0"],
    ["requests!=2.*", "!=2.*"],
    ["requests @ https://example.test/requests-2.0.tar.gz", "@ direct URL"],
  ])("checks the latest version for %s and does not count it as up to date", async (line, constraint) => {
    const out = await audit(line);
    expect(sent).toEqual([`requests@${LATEST}`]);
    expect(out.dependencies[0]).toMatchObject({
      name: "requests",
      current_version: null,
      checked_version: LATEST,
      version_source: "latest",
      is_outdated: false,
      declared_constraint: constraint,
    });
    expect(out.outdated_count).toBe(0);
    expect(out.summary.up_to_date).toBe(0);
  });

  it("adds no constraint to a bare name", async () => {
    const out = await audit("requests  # any");
    expect(out.dependencies[0]).toMatchObject({ checked_version: LATEST, version_source: "latest" });
    expect(out.dependencies[0]).not.toHaveProperty("declared_constraint");
  });

  it("reports the constraint when the registry lookup fails, and marks a dependency with no bound unchecked", async () => {
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) =>
      String(input).endsWith("/pypi/flask/json") ? json({}, 503) : answer(input, init),
    );
    const out = await audit("flask!=3.0\nrequests==2.31.0");
    expect(out.dependencies[0]).toMatchObject({ declared_constraint: "!=3.0", checked: false, unavailable: true });
    expect(sent).toEqual(["requests@2.31.0"]);
  });
});

describe("a line that names no package", () => {
  it.each([
    "git+https://user:secret@example.test/acme/widget.git@v1",
    "https://example.test/widget-1.0.tar.gz",
    "./vendor/widget",
  ])("is listed as not checked and no registry package is looked up for it: %s", async (line) => {
    const out = await audit(`${line}\nrequests==2.31.0`);
    expect(sent).toEqual(["requests@2.31.0"]);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("pypi.org"))).toHaveLength(1);
    expect(out.dependencies[0]).toMatchObject({ checked: false, current_version: null, error: expect.stringContaining("not checked") });
    expect(JSON.stringify(out)).not.toContain("secret");
    expect(out.summary).toMatchObject({ unchecked: 1, errors: 1 });
  });
});

it("keeps each version's own advisories when one package is declared twice", async () => {
  advisories = { "widget@1.0.0": "GHSA-old", "widget@2.0.0": "GHSA-new" };
  const out = await audit('widget==1.0.0 ; python_version<"3.9"\nwidget==2.0.0 ; python_version>="3.9"');
  expect(out.dependencies.map((d) => (d.vulnerabilities as Array<{ id: string }>).map((v) => v.id))).toEqual([["GHSA-old"], ["GHSA-new"]]);
});
