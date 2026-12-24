/**
 * Upstream replay contract tests for network executors (H7c batch 2,
 * architecture review §7.1 and §7.4 item 4).
 *
 * offline-contract.test.ts judges the executors that need no network. This
 * file judges executors that call an upstream: each recording under
 * __fixtures__/upstream/ holds what the upstream answered once, live, on the
 * manifest's known_answer input (captured by scripts/record-upstream.ts). The
 * real executor runs on that input with `fetch` answering only from the
 * recording, DNS stubbed and the clock frozen at the capture moment, and its
 * output is judged with the production runner's own rules. A change that
 * breaks how the executor builds its request or parses the answer fails CI.
 *
 * A saved executor output would prove nothing here (§7.1); a replayed
 * upstream answer does, and the perturbation test below proves it per slug:
 * with the recorded bodies emptied, hollowed or skewed, the contract must fail.
 *
 * What this cannot see is the upstream changing. That is the weekly
 * `record-upstream.ts --check` run in weekly-drift.yml; see the README in
 * __fixtures__/upstream/ for re-capture.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import net from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { getDeactivatedCapabilities } from "./auto-register.js";
import { createReplayFetch, loadRecordings, recordedResponse, type Perturbation, type UpstreamRecording } from "../test-helpers/upstream-replay.js";
import { judgeKnownAnswer, knownAnswerCheckCount, loadExecutor, loadManifest } from "../test-helpers/known-answer-contract.js";

// validateUrl resolves the host before every safeFetch; without this the
// replay would still touch DNS. A failed lookup is what validateUrl tolerates.
vi.mock("dns/promises", () => {
  const offline = async () => {
    throw Object.assign(new Error("DNS blocked in upstream replay test"), { code: "ENOTFOUND" });
  };
  return { default: { resolve4: offline, resolve6: offline }, resolve4: offline, resolve6: offline };
});

const NETWORK_SOURCE_TYPES = new Set(["api", "scrape"]);

/**
 * Floor on the number of executors judged here. A gate whose input set
 * shrinks to nothing passes vacuously (LESSONS.md F5). Raise it as recordings
 * are added; never lower it to make a red run green.
 *
 * Lowered once, from 32 to 30, on 2026-12-22: the address-geocode and
 * address-validate recordings were answers from the public Nominatim
 * instance, which those executors no longer call (they run on Geoapify only;
 * Nominatim's terms forbid reselling its results). A recording of a retired
 * upstream proves nothing about the code that runs. Re-capturing both on
 * Geoapify needs a live key and a recorder that redacts the `apiKey` query
 * parameter; raise this back to 32 when they are added.
 *
 * Lowered again, from 30 to 29, on 2026-12-23 for the same reason: the
 * weather-lookup recording was an Open-Meteo answer, and that executor now
 * runs on MET Norway. MET may only be called with our identifying
 * User-Agent, so the new recording is made from production after the switch;
 * raise this by one when it is added.
 */
const MIN_RECORDED = 29;

/**
 * Modules that reach the network without `fetch`. An executor whose import
 * graph uses one would make real I/O under replay, so it may not be recorded.
 * The two allowed files are fetch's own SSRF guard: safe-fetch.ts hands its
 * agents to fetch (stubbed here), and url-validator.ts uses dns/promises
 * (mocked above).
 */
const NETWORK_MODULE = /(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\(\s*)["'](?:node:)?(?:dns|net|tls|http|https|http2|dgram|undici)(?:\/promises)?["']/;
const ALLOWED_NETWORK_FILES = new Set(["lib/safe-fetch.ts", "lib/url-validator.ts"]);
const SRC = resolve(import.meta.dirname, "..");

function importGraph(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file) || !existsSync(file)) return seen;
  seen.add(file);
  const source = readFileSync(file, "utf8");
  for (const m of source.matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/g)) {
    importGraph(resolve(dirname(file), m[1]).replace(/\.js$/, ".ts"), seen);
  }
  return seen;
}

const THREW = "executor threw: ";
const recordings = loadRecordings();
const deactivated = getDeactivatedCapabilities();

async function replay(recording: UpstreamRecording, perturb?: Perturbation) {
  vi.setSystemTime(new Date(recording.recorded_at));
  const replayFetch = createReplayFetch(recording.exchanges, { perturb, input: recording.input });
  vi.stubGlobal("fetch", replayFetch.fetch);
  const manifest = loadManifest(recording.slug);
  const executor = await loadExecutor(manifest);
  if (!executor) throw new Error(`${recording.slug}: no executor registered`);
  try {
    const result = await executor(structuredClone(recording.input));
    return { replayFetch, failures: judgeKnownAnswer(manifest, result.output) };
  } catch (err) {
    return { replayFetch, failures: [`${THREW}${err instanceof Error ? err.message : String(err)}`] };
  }
}

// Backstop for any socket the import-graph guard below cannot see (bare
// packages, computed imports). Built-in modules are one shared instance, so
// this covers every importer of net, tls, http and undici alike.
const realConnect = net.Socket.prototype.connect;
beforeAll(() => {
  net.Socket.prototype.connect = function () {
    throw new Error("socket blocked in upstream replay test");
  } as typeof realConnect;
});
afterAll(() => {
  net.Socket.prototype.connect = realConnect;
});

beforeEach(() => {
  // A fresh module graph per run: module-level caches (ECB rates, the ESMA
  // register) would otherwise answer from an earlier test and skip the replay.
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("upstream replay contract: network executors", () => {
  it(`judges at least ${MIN_RECORDED} executors`, () => {
    expect(recordings.length).toBeGreaterThanOrEqual(MIN_RECORDED);
  });

  it("records only active network executors, each on its current known_answer input", () => {
    const problems = recordings.flatMap((r) => {
      const manifest = loadManifest(r.slug);
      const out: string[] = [];
      if (!NETWORK_SOURCE_TYPES.has(String(manifest.data_source_type))) out.push(`${r.slug}: data_source_type ${manifest.data_source_type} belongs in offline-contract.test.ts`);
      if (deactivated.has(r.slug)) out.push(`${r.slug}: deactivated; delete its recording`);
      if (knownAnswerCheckCount(manifest) === 0) out.push(`${r.slug}: known_answer asserts nothing`);
      if (JSON.stringify(r.input) !== JSON.stringify(manifest.test_fixtures?.known_answer?.input)) {
        out.push(`${r.slug}: manifest known_answer input changed since the recording; re-capture with scripts/record-upstream.ts`);
      }
      return out;
    });
    expect(problems).toEqual([]);
  });

  it("records no executor that reaches the network without fetch", () => {
    const reaching = recordings.flatMap((r) =>
      [...importGraph(resolve(SRC, "capabilities", `${r.slug}.ts`))]
        .map((file) => file.slice(SRC.length + 1))
        .filter((rel) => !ALLOWED_NETWORK_FILES.has(rel) && NETWORK_MODULE.test(readFileSync(resolve(SRC, rel), "utf8")))
        .map((rel) => `${r.slug} -> ${rel}`),
    );
    expect(reaching).toEqual([]);
  });

  it.each(recordings.map((r) => [r.slug, r] as const))("%s meets its known answer on the recorded upstream", async (slug, recording) => {
    const { replayFetch, failures } = await replay(recording);
    expect(replayFetch.misses, `${slug}: requests the recording cannot answer`).toEqual([]);
    expect(replayFetch.served.length, `${slug}: never asked the upstream`).toBeGreaterThan(0);
    expect(failures, slug).toEqual([]);
  }, 30_000);

  // A throw only shows the executor rejects the perturbed body. The proof
  // needs output that the judge reads and rejects, under one of the
  // perturbations.
  it.each(recordings.map((r) => [r.slug, r] as const))("%s fails its known answer when the upstream content is gone", async (slug, recording) => {
    const judged: string[] = [];
    for (const mode of ["empty", "hollow", "skew", "hollow-but-key"] as const) {
      const { failures } = await replay(recording, mode);
      judged.push(...failures.filter((f) => !f.startsWith(THREW)));
      vi.resetModules();
    }
    expect(judged.length, `${slug}: no perturbation of the recorded content fails a contract check, so the test above proves nothing about parsing`).toBeGreaterThan(0);
  }, 30_000);

  it("keeps only the values the caller sent, when it hollows a body around its key", async () => {
    const body = { id: "923609016", name: "MADE-UP AS", failed: false, staff: 5, links: ["https://example.com/923609016"] };
    const recorded = { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(body), body_encoding: "utf8" as const };
    const answer = await recordedResponse("https://example.com", recorded, "hollow-but-key", new Set(["923609016"])).json();
    expect(answer).toEqual({ id: "923609016", name: "", failed: true, staff: 5007, links: [""] });
  });

  it("no-bankruptcy-check fails on the name and the flags of the record, not on the number it was asked for", async () => {
    const recording = recordings.find((r) => r.slug === "no-bankruptcy-check")!;
    const { failures } = await replay(recording, "hollow-but-key");
    expect(failures.filter((f) => f.startsWith(THREW))).toEqual([]);
    expect(failures.map((f) => f.split(":")[0])).toEqual(
      expect.arrayContaining(["company_name", "has_bankruptcy_filing", "is_under_dissolution", "is_under_compulsory_dissolution"]),
    );
    expect(failures.filter((f) => f.startsWith("org_number"))).toEqual([]);
  });
});
