/**
 * `workflow-security-audit` on hostile input: output size, time, and a risk
 * level that never understates what was found or could have been missed.
 * Second review of PR #1259, 2026-12-22, plus the list-as-key parser path found
 * while fixing it. Bomb sizes are kept small enough that the unfixed executor
 * fails these rather than hanging the worker.
 *
 * Fail-before receipt:
 * archive/receipts/2026-12-22-test-run-wsa-review2-fail-before.json.
 */

import { describe, expect, it } from "vitest";
import "./workflow-security-audit.js";
import { getExecutor } from "./index.js";

type Finding = { severity: string; category: string; location: string; description: string };
type Output = {
  risk_level: string;
  findings_count: number;
  findings: Finding[];
  summary: Record<string, number>;
  truncated: boolean;
  truncation_reason?: string;
  incomplete: boolean;
  steps_audited: number;
};

const MB = 1024 * 1024;

async function run(workflow: string) {
  expect(Buffer.byteLength(workflow, "utf8")).toBeLessThanOrEqual(64 * 1024);
  const started = performance.now();
  const out = ((await getExecutor("workflow-security-audit")!({ workflow })) as { output: Output }).output;
  const ms = performance.now() - started;
  const bytes = Buffer.byteLength(JSON.stringify(out), "utf8");
  expect(bytes).toBeLessThan(MB);
  expect(ms).toBeLessThan(2000);
  return out;
}

const head = (on = "[push]") => ["name: x", `on: ${on}`, "permissions: {}"];
const job = ["jobs:", "  a:", "    runs-on: ubuntu-latest", "    steps:"];

/** a0 is ten strings, each later level ten aliases of the one before. */
function nestedAliases(levels: number): string[] {
  const lines = [`a0: &a0 [${Array(10).fill("x").join(",")}]`];
  for (let i = 1; i <= levels; i++) lines.push(`a${i}: &a${i} [${Array(10).fill(`*a${i - 1}`).join(",")}]`);
  return lines;
}

/** One step whose env holds 500 lower-case secret variables: 500 low findings. */
const lowPadding = [
  "      - env:",
  ...Array.from({ length: 500 }, (_, i) => `          k${i}: \${{ secrets.X }}`),
];

describe("only strings reach the output", () => {
  for (const field of ["name", "id"]) {
    it(`a nested-alias ${field} is not expanded`, async () => {
      // 10^6 elements from under 500 bytes; unfixed, 20 MB of description.
      const out = await run([...head(), ...nestedAliases(5), ...job, `      - ${field}: *a5`, "        uses: a/b@main"].join("\n"));
      expect(out.findings[0]!.description).toContain('Action "step 1"');
      expect(out.risk_level).toBe("critical");
      expect(out.truncated).toBe(false);
    });
  }

  it("a non-string uses is reported without being echoed", async () => {
    const out = await run([...head(), ...nestedAliases(5), ...job, "      - uses: *a5"].join("\n"));
    expect(out.findings).toHaveLength(1);
    expect(out.risk_level).toBe("medium");
  });

  it("a list used as a mapping key is refused instead of joined", async () => {
    const workflow = [
      ...head(),
      `s: &s "${"x".repeat(32_000)}"`,
      `l: &l [${Array(3000).fill("*s").join(",")}]`,
      "m:",
      ...Array(5).fill("  - *l : 1"),
    ].join("\n");
    await expect(run(workflow)).rejects.toThrow(/Invalid YAML: a list cannot be used as a mapping key/);
    // The method swapped during parsing is put back, after a refusal too.
    expect(String([1, 2])).toBe("1,2");
    expect(String(new Uint8Array([1, 2]))).toBe("1,2");
  });
});

describe("findings that do not fit are still counted, most severe kept", () => {
  it("500 low findings do not hide a later @main step", async () => {
    const out = await run([...head(), ...job, ...lowPadding, "      - uses: evil/x@main"].join("\n"));
    expect(out.risk_level).toBe("critical");
    expect(out.summary).toEqual({ critical: 1, high: 0, medium: 1, low: 500, info: 0 });
    expect(out.findings).toHaveLength(500);
    expect(out.findings.filter((f) => f.severity !== "low").map((f) => f.severity)).toEqual(["critical", "medium"]);
    expect(out.truncated).toBe(true);
    expect(out.truncation_reason).toMatch(/500 most severe of 502/);
    expect(out.incomplete).toBe(false);
    expect(out.steps_audited).toBe(2);
  });

  for (const on of ["pull_request_target", "[push, pull_request_target]", "{ pull_request_target: null }"]) {
    it(`500 low findings do not hide the trigger in "on: ${on}"`, async () => {
      const out = await run([...head(on), ...job, ...lowPadding].join("\n"));
      expect(out.risk_level).toBe("critical");
      expect(out.findings.some((f) => f.category === "dangerous_triggers")).toBe(true);
      expect(out.truncated).toBe(true);
    });
  }

  it("more critical findings than the cap: all counted, 500 returned", async () => {
    const lines = [...head(), ...job, "      - &s", "        uses: evil/x@main", ...Array(600).fill("      - *s")];
    const out = await run(lines.join("\n"));
    expect(out.summary.critical).toBe(601);
    expect(out.findings).toHaveLength(500);
    expect(out.findings.every((f) => f.severity === "critical")).toBe(true);
    expect(out.truncated).toBe(true);
    expect(out.risk_level).toBe("critical");
  });
});

describe("unexamined steps never read as a lower risk", () => {
  const wide = (extra: string[] = [], on = "[push]") => [
    ...head(on),
    ...job,
    ...extra,
    "      - &s",
    "        run: npm ci",
    ...Array(2000).fill("      - *s"),
    "      - uses: evil/x@main",
  ].join("\n");

  it("past the step cap the level is unknown, and incomplete is set", async () => {
    const out = await run(wide());
    expect(out.incomplete).toBe(true);
    expect(out.truncated).toBe(true);
    expect(out.risk_level).toBe("unknown");
    expect(out.truncation_reason).toMatch(/not audited/);
  });

  it("a critical finding already seen stays critical", async () => {
    const out = await run(wide([], "pull_request_target"));
    expect(out.incomplete).toBe(true);
    expect(out.risk_level).toBe("critical");
  });

  it("later jobs still have their permissions checked after the step cap", async () => {
    const out = await run([wide(), "  b:", "    permissions: write-all", "    steps: []"].join("\n"));
    expect(out.findings.map((f) => f.location)).toContain("jobs.b");
    expect(out.risk_level).toBe("critical");
  });
});

describe("echoed strings are clipped and repeated work is memoised", () => {
  const long = (c: string, n: number) => c.repeat(n);

  it("a 30 KB job name does not repeat in every location", async () => {
    const lines = [...head(), "jobs:", `  ${long("j", 1000)}:`, "    steps:", "      - &s", "        uses: evil/x@main", ...Array(400).fill("      - *s")];
    const out = await run(lines.join("\n"));
    expect(out.findings[0]!.location.length).toBeLessThan(230);
  });

  for (const [what, step] of [
    ["uses", `uses: ${long("o", 10_000)}/${long("r", 10_000)}@${long("b", 10_000)}`],
    ["unrecognised uses", `uses: ${long("u", 30_000)}`],
    ["step name", `{ name: ${long("n", 30_000)}, uses: evil/x@main }`],
    ["non-ASCII step name", `{ name: "${long("\\u0001", 8_000)}", uses: evil/x@main }`],
    ["env key", `env: { ? ${long("k", 1000)} : "\${{ secrets.X }}" }`],
    ["echoed ref", `run: echo \${{ secrets.${long("A", 30_000)} }}`],
  ] as const) {
    it(`an aliased long ${what} stays small`, async () => {
      const out = await run([...head(), ...job, "      - &s", `        ${step}`, ...Array(600).fill("      - *s")].join("\n"));
      expect(out.findings.every((f) => f.description.length < 800)).toBe(true);
    });
  }

  it("long write scope names are clipped", async () => {
    const scopes = [1, 2, 3, 4].map((i) => `  s${i}${long("z", 900)}: write`);
    const out = await run([...head().slice(0, 2), "permissions:", ...scopes, ...job, "      - run: ls"].join("\n"));
    expect(out.findings[0]!.description.length).toBeLessThan(400);
  });

  it("2,000 secret refs aliased over 2,000 steps are analysed once", async () => {
    const refs = Array(2000).fill("${{ secrets.A }}").join("");
    const started = performance.now();
    const out = await run([...head(), ...job, "      - &s", `        run: "echo ${refs}"`, ...Array(1999).fill("      - *s")].join("\n"));
    expect(performance.now() - started).toBeLessThan(1000);
    expect(out.summary.critical).toBe(2000 * 2000);
    expect(out.findings).toHaveLength(500);
  });
});

describe("aliases are de-duplicated per role, not across roles", () => {
  it("a map seen first as env is still checked as permissions", async () => {
    const workflow = [
      ...head(),
      ...job,
      "      - env: &m",
      "          contents: write",
      "          issues: write",
      "          packages: write",
      "          actions: write",
      "  b:",
      "    permissions: *m",
      "    steps: []",
    ].join("\n");
    const out = await run(workflow);
    expect(out.findings.map((f) => f.location)).toEqual(["jobs.b"]);
  });
});
