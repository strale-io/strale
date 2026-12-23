/**
 * `workflow-security-audit` must stay cheap on hostile YAML before x402 opens
 * it to anyone with a wallet (startup block 0176).
 *
 * ## The finding
 *
 * Review of PR #1259, 2026-12-22. js-yaml resolves an alias to the SAME object,
 * not a copy, so `s: &S [N steps]` and M jobs each set to `steps: *S` hand the
 * audit loop N x M steps from N + M lines of input. The reviewer measured
 * 1000 x 1000 (37 KB) at 6.1 s of blocked event loop and 1.35 GB of heap, and
 * 3000 x 3000 (111 KB) past 120 s. js-yaml's `maxTotalMergeKeys` budget does
 * not apply: that counts `<<` merges, and a plain alias is not a merge.
 *
 * A second path turned up while measuring the first: the echoed-secret check
 * built `new RegExp("echo.*" + ref, "i")` once per secret reference and ran it
 * over the whole `run` string. With many references and many `echo`s and no
 * match, `.*` backtracks from every `echo`, so one 94 KB step took 60 s.
 *
 * ## The fix, and what the tests pin
 *
 *   - Input over 64 KB is refused before js-yaml sees it.
 *   - An aliased job, step list, env map or permissions map is audited once.
 *   - At most 2,000 steps are walked and 500 findings returned; past either,
 *     `truncated` is true.
 *   - The echoed-secret check is one linear pass per distinct `run` string.
 *
 * The bomb sizes here are chosen so the UNFIXED executor still finishes inside
 * the test timeout (about 0.4 s for 200 x 300, about 1.7 s for the echo case)
 * while failing. A test that becomes the DoS when the
 * DoS returns is the wrong shape: see the note in
 * workflow-security-audit.merge-bomb.test.ts. Counts carry the proof for
 * the alias and size cases; the echo case can only be shown by time, so its
 * bound (1 s, against about 1.7 s unfixed and a few ms fixed) is the one timing
 * assertion that does work here.
 *
 * ## Fail-before
 *
 * Run against the executor before this change, 7 of 11 fail: all four
 * amplification tests (120,000 findings for the 200 x 300 bomb, no
 * `truncated`, 1.7 s on the echo case), both oversize refusals (the input
 * reached js-yaml and failed as "Invalid YAML", or parsed), and the shared
 * step-list test. The under-cap test and the three golden-findings tests pass
 * before and after, which is the point of them.
 * Receipt: archive/receipts/2026-12-22-test-run-wsa-alias-bomb-fail-before.json.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import "./workflow-security-audit.js";
import { getExecutor } from "./index.js";
import { isRefusalMessage } from "../lib/capability-refusal.js";

type Finding = { severity: string; category: string; location: string; description: string };
type Output = {
  risk_level: string;
  findings_count: number;
  findings: Finding[];
  summary: Record<string, number>;
  checks_performed: string[];
  truncated?: boolean;
  steps_audited?: number;
};

const run = async (workflow: string) =>
  ((await getExecutor("workflow-security-audit")!({ workflow })) as { output: Output }).output;

const FIXTURES = resolve(import.meta.dirname, "__fixtures__", "workflow-security-audit");

/** N steps under one anchor, M jobs each aliasing the whole list. */
function aliasBomb(n: number, m: number): string {
  const lines = ["name: bomb", "on: [push]", "permissions: {}", "s: &S"];
  for (let i = 0; i < n; i++) lines.push(`  - uses: foo/bar@v${i}`);
  lines.push("jobs:");
  for (let j = 0; j < m; j++) lines.push(`  j${j}:`, "    runs-on: ubuntu-latest", "    steps: *S");
  return lines.join("\n");
}

describe("alias amplification is bounded", () => {
  it("a 200 x 300 step-list alias bomb audits the list once and returns bounded findings", async () => {
    const started = performance.now();
    const out = await run(aliasBomb(200, 300));
    const ms = performance.now() - started;

    // 200 steps, each a mutable tag from an untrusted publisher: 2 findings a
    // step, once. Unfixed, the same list is walked 300 times: 120,000 findings.
    expect(out.findings.length).toBe(400);
    expect(out.findings.every((f) => f.location.startsWith("jobs.j0."))).toBe(true);
    expect(out.steps_audited).toBe(200);
    expect(out.truncated).toBe(false);
    expect(ms).toBeLessThan(1000);
  });

  it("aliased jobs are audited once, too", async () => {
    const lines = ["name: bomb", "on: [push]", "permissions: {}", "j: &J", "  runs-on: self-hosted", "  steps:"];
    for (let i = 0; i < 200; i++) lines.push(`    - uses: foo/bar@v${i}`);
    lines.push("jobs:");
    for (let k = 0; k < 200; k++) lines.push(`  k${k}: *J`);
    const out = await run(lines.join("\n"));
    // One runner finding plus 2 per step, for the first job only.
    expect(out.findings.length).toBe(401);
    expect(out.steps_audited).toBe(200);
  });

  it("caps steps walked at 2,000 and findings at 500, and says so", async () => {
    // Distinct (non-aliased) steps, so de-duplication does not apply: the caps do.
    const lines = ["name: wide", "on: [push]", "permissions: {}", "jobs:"];
    for (let j = 0; j < 30; j++) {
      lines.push(`  j${j}:`, "    runs-on: ubuntu-latest", "    steps:");
      for (let i = 0; i < 100; i++) lines.push("      - run: npm ci");
    }
    const quiet = await run(lines.join("\n"));
    expect(quiet.steps_audited).toBe(2000);
    expect(quiet.truncated).toBe(true);

    const noisy = await run(aliasBomb(300, 1).replace("permissions: {}\n", "") + "\n" +
      Array.from({ length: 5 }, (_, j) => `  x${j}:\n    steps:\n` +
        Array.from({ length: 100 }, (_, i) => `      - uses: o${j}/r@v${i}`).join("\n")).join("\n"));
    expect(noisy.findings.length).toBe(500);
    expect(noisy.findings_count).toBe(500);
    expect(noisy.truncated).toBe(true);
  });

  it("the echoed-secret check is linear in the run string", async () => {
    // Many secret references, then many echos, no match: the old per-reference
    // `echo.*REF` regex backtracked from every echo for every reference.
    // One step, about 17.5 KB, well under the size cap.
    const refs = Array.from({ length: 400 }, (_, i) => "${{ secrets.A" + "B".repeat(i % 20) + " }}").join(" ");
    const body = `${refs} ${"echo ".repeat(1500)}`;
    const workflow = `name: x\non: [push]\npermissions: {}\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: "${body}"\n`;
    expect(Buffer.byteLength(workflow, "utf8")).toBeLessThan(64 * 1024);
    const started = performance.now();
    const out = await run(workflow);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(out.findings.filter((f) => f.category === "secret_exposure")).toHaveLength(0);
    expect(out.truncated).toBe(false);
  });
});

describe("oversize input is refused before parsing", () => {
  it("refuses more than 64 KB, as an input refusal, without reaching js-yaml", async () => {
    // Deliberately invalid YAML: if the parser saw it, the error would be
    // "Invalid YAML". The size refusal must come first.
    const oversize = "name: big\n" + "x: [\n".repeat(14_000);
    expect(Buffer.byteLength(oversize, "utf8")).toBeGreaterThan(64 * 1024);
    const err = await run(oversize).then(
      () => null,
      (e: Error) => e,
    );
    expect(err).not.toBeNull();
    expect(err!.message).toMatch(/64 KB/);
    expect(err!.message).not.toMatch(/Invalid YAML/);
    // Recognised as the caller's input to change, so it never trips the
    // breaker or the quality floor (and, like every failure, is not billed).
    expect((err as { isCapabilityRefusal?: boolean }).isCapabilityRefusal).toBe(true);
    expect(isRefusalMessage(err!.message)).toBe(true);
  });

  it("counts bytes, not characters", async () => {
    // 22,000 three-byte characters is 66 KB under a 22,000-character length.
    const multibyte = `name: "${"€".repeat(22_000)}"\non: [push]\njobs: {}\n`;
    await expect(run(multibyte)).rejects.toThrow(/64 KB/);
  });

  it("accepts a workflow just under the cap", async () => {
    const lines = ["name: ok", "on: [push]", "permissions: {}", "jobs:", "  a:", "    runs-on: ubuntu-latest", "    steps:"];
    while (lines.join("\n").length < 60 * 1024) lines.push("      - run: npm test # padding padding padding");
    const out = await run(lines.join("\n"));
    expect(out.risk_level).toBe("low");
  });
});

describe("ordinary workflows give the same findings as before the fix", () => {
  const expected = JSON.parse(readFileSync(resolve(FIXTURES, "expected-findings.json"), "utf8")) as Record<
    string,
    Omit<Output, "truncated" | "steps_audited">
  >;

  for (const name of ["representative", "minimal"]) {
    it(`${name}.yaml`, async () => {
      // expected-findings.json was captured from the executor BEFORE this
      // change; the one finding for the tagged docker image was added with the
      // detection-gap fixes (workflow-security-audit.detection.test.ts).
      // Pinned rules it covers: mutable tags and branches, untrusted
      // publishers, an unrecognised ref, a local ref skipped,
      // write-all, more than three write scopes, a self-hosted runner merged
      // in through `<<`, echoed secrets (including ECHO in capitals and a ref
      // echoed twice, which yields two findings), a secret echoed only on an
      // earlier line (not flagged), curl exfiltration, a lower-case secret env
      // var, pull_request_target and workflow_dispatch.
      const out = await run(readFileSync(resolve(FIXTURES, `${name}.yaml`), "utf8"));
      const { risk_level, findings_count, findings, summary, checks_performed } = out;
      expect({ risk_level, findings_count, findings, summary, checks_performed }).toEqual(expected[name]);
    });
  }

  it("a ref split across a line break after echo is still caught, as before", async () => {
    // `\s*` inside the reference pattern spans newlines; the old regex matched
    // the reference literally, newline included. The linear check keeps that.
    const workflow = 'name: x\non: [push]\npermissions: {}\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: "echo ${{\\n secrets.SPLIT }}"\n';
    const out = await run(workflow);
    expect(out.findings.filter((f) => f.category === "secret_exposure")).toHaveLength(1);
  });

  it("a step list shared by alias is reported once, under the first job", async () => {
    const workflow = [
      "name: x", "on: [push]", "permissions: {}", "jobs:",
      "  a:", "    runs-on: ubuntu-latest", "    steps: &shared", "      - uses: actions/checkout@v4",
      "  b:", "    runs-on: ubuntu-latest", "    steps: *shared",
    ].join("\n");
    const out = await run(workflow);
    expect(out.findings.map((f) => f.location)).toEqual(["jobs.a.steps[0]"]);
  });
});
