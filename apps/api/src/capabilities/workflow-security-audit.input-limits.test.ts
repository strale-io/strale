/**
 * `workflow-security-audit`: what reaches the YAML parser, and how a refusal is
 * accounted for (PR #1259 review of d2a1eb87, 2026-12-22).
 *
 *   - `yaml`'s `foldLines` takes whitespace-run length times scalar length, so
 *     62,000 spaces in one scalar held the event loop for 10 s.
 *   - `yaml` does not treat a lone CR as a line break, so a comment swallowed
 *     the trigger after it and the workflow read as low risk.
 *   - `Invalid YAML: …` was a plain Error, which the circuit breaker counted.
 *
 * And of 5519e0a2 (2026-12-23): U+0085, U+2028 and U+2029 hid a trigger the same
 * way, a 1,000-space bound still cost 0.6 s, and parsing collected an error per
 * line. Fail-before receipt:
 * archive/receipts/2026-12-23-test-run-wsa-round5-fail-before.json.
 *
 * Fail-before receipt:
 * archive/receipts/2026-12-22-test-run-wsa-input-limits-fail-before.json.
 */

import { beforeAll, describe, expect, it, vi } from "vitest";

const getDb = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("the circuit breaker reached the database");
  }),
);
vi.mock("../db/index.js", () => ({ getDb }));

import "./workflow-security-audit.js";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { isUserInputError, recordFailure } from "../lib/circuit-breaker.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";

type Output = { risk_level: string; findings: Array<{ severity: string; location: string }> };

const run = async (workflow: string) =>
  ((await getExecutor("workflow-security-audit")!({ workflow })) as { output: Output }).output;

const refusalOf = async (workflow: string): Promise<Error> => {
  try {
    await run(workflow);
  } catch (e) {
    return e as Error;
  }
  throw new Error("expected a refusal");
};

/**
 * The result or the refusal message, and how long it took: the smaller of wall
 * time and this process's CPU time, so a test runner sharing its cores with
 * other files does not read as a slow parser.
 */
const timed = async (workflow: string) => {
  const started = performance.now();
  const cpu = process.cpuUsage();
  const result = await run(workflow).then(
    () => "audited",
    (e: Error) => e.message,
  );
  const used = process.cpuUsage(cpu);
  return { result, ms: Math.min(performance.now() - started, (used.user + used.system) / 1000) };
};

const HEAD = "on: push\njobs:\n  a:\n    steps: []\n";
/** Repeats `unit` to about `length` characters. */
const fill = (unit: string, length = 62_000) => unit.repeat(Math.floor(length / unit.length));
const SPACES = " ".repeat(62_000);
const RUN = " ".repeat(100);
/**
 * Milliseconds any one input may take. The worst measured is about 120; at a run
 * bound of 1,000, or collecting every parse error, inputs below take longer.
 */
const LIMIT_MS = 400;

beforeAll(async () => {
  await run(HEAD);
});

describe("long whitespace runs are refused before parsing", () => {
  const cases: Array<[string, string]> = [
    ["spaces in a single-quoted scalar", `${HEAD}k: 'a\n${SPACES}b'\n`],
    ["spaces in a double-quoted scalar", `${HEAD}k: "a\n${SPACES}b"\n`],
    ["spaces in a plain scalar", `${HEAD}k: a\n${SPACES}b\n`],
    ["tabs in a single-quoted scalar", `${HEAD}k: 'a\n ${"\t".repeat(62_000)}b'\n`],
    ["tabs and spaces mixed", `${HEAD}k: 'a\n${fill(" \t")}b'\n`],
    ["lone CRs around the run", `on: push\rjobs: {}\rk: 'a\r${SPACES}b'\r`],
    ["one more than the bound", `${HEAD}k: a${RUN} b\n`],
    ["101 tabs", `${HEAD}k: a${"\t".repeat(101)}b\n`],
  ];
  for (const [what, workflow] of cases) {
    it(what, async () => {
      const { result, ms } = await timed(workflow);
      expect(result).toMatch(/^'workflow' must be free of runs of more than 100 spaces or tabs/);
      expect(ms).toBeLessThan(LIMIT_MS);
    });
  }

  it("a run of exactly the bound is audited", async () => {
    await expect(run(`${HEAD}k: a${" ".repeat(99)} b\n`)).resolves.toBeDefined();
  });
});

describe("the worst inputs that do reach the parser finish quickly", () => {
  const cases: Array<[string, string]> = [
    ["a run at the bound, then a long single-quoted line", `${HEAD}k: 'a\n${RUN}${fill("b")}'\n`],
    ["a run at the bound, then a long plain line", `${HEAD}k: a\n${RUN}${fill("b")}\n`],
    ["runs at the bound all along one line", `${HEAD}k: 'a\n${RUN}${fill(`x${" ".repeat(99)}`)}'\n`],
    ["many scalars each with a run at the bound", `${HEAD}l:\n${fill(`- 'a\n${RUN}b'\n`)}`],
    ["short lines of spaces in single quotes", `${HEAD}k: 'a\n${fill("     \n")} b'\n`],
    ["short lines of spaces in double quotes", `${HEAD}k: "a\n${fill("     \n")} b"\n`],
    ["newline and space pairs in quotes", `${HEAD}k: 'a${fill("\n ")} b'\n`],
    ["tabs and newlines mixed in quotes", `${HEAD}k: 'a\n${fill(" \t \n")} b'\n`],
    ["escaped newlines in double quotes", `${HEAD}k: "a${fill("\\\n  ")} b"\n`],
    ["short lines of spaces in a plain scalar", `${HEAD}k: a\n${fill("     \n")} b\n`],
    ["whitespace lines in a literal block", `${HEAD}k: |\n${fill("     \n")}  b\n`],
    ["whitespace lines in a folded block", `${HEAD}k: >\n${fill("     \n")}  b\n`],
    ["trailing blank lines in a kept block", `${HEAD}k: |+\n  b\n${fill("\n")}end: 1\n`],
    ["tab lines after a block", `${HEAD}k: |\n  b\n${fill("\t\n")}end: 1\n`],
    ["comment lines", `${HEAD}${fill("#\n")}`],
    ["flow sequence of commas", `${HEAD}k: [${fill(",")}]\n`],
    ["unbalanced closing brackets", `${HEAD}k: ${fill("]")}\n`],
    ["unterminated quotes on every line", `${HEAD}${fill('- "x\ny\n')}`],
    ["an error on every line of a flow mapping", `${HEAD}k: {${fill("@\n", 65_000)}`],
    ["an error on every line of a flow sequence", `${HEAD}k: [${fill("'\n", 65_000)}`],
    ["a directive on every line", fill("%\n", 65_000)],
  ];
  for (const [what, workflow] of cases) {
    it(what, async () => {
      // Best of three: the bound is on the work, not on a busy test runner.
      let ms = Infinity;
      for (let i = 0; i < 3 && ms >= LIMIT_MS; i++) ms = Math.min(ms, (await timed(workflow)).ms);
      expect(ms).toBeLessThan(LIMIT_MS);
    });
  }
});

describe("a lone CR is a line break", () => {
  const steps = "jobs:\n  a:\n    steps:\n      - run: ls\n";
  const triggered: Array<[string, string]> = [
    ["a comment before the trigger", `name: x # hi\ron: pull_request_target\n${steps}`],
    ["CR only", `name: x # hi\non: pull_request_target\n${steps}`.replaceAll("\n", "\r")],
    ["CRLF", `name: x # hi\non: pull_request_target\n${steps}`.replaceAll("\n", "\r\n")],
    ["a comment line of its own", `name: x\n# hi\ron: pull_request_target\n${steps}`],
  ];
  for (const [what, workflow] of triggered) {
    it(what, async () => {
      const out = await run(workflow);
      expect(out.risk_level).toBe("critical");
      expect(out.findings).toContainEqual(
        expect.objectContaining({ severity: "critical", location: "on.pull_request_target" }),
      );
    });
  }

  it("a comment before write-all permissions", async () => {
    const out = await run(`on: push # hi\rpermissions: write-all\n${steps}`);
    expect(out.findings).toContainEqual(expect.objectContaining({ severity: "critical", location: "workflow" }));
  });
});

describe("Unicode line breaks, which GitHub reads and `yaml` does not, are refused", () => {
  for (const [name, code] of [["U+0085", 0x85], ["U+2028", 0x2028], ["U+2029", 0x2029]] as const) {
    it(`${name} cannot hide a trigger behind a comment`, async () => {
      const workflow = `name: x # hi${String.fromCharCode(code)}on: pull_request_target\njobs:\n  a:\n    steps:\n      - run: ls\n`;
      const e = await refusalOf(workflow);
      expect(e.message).toMatch(/^'workflow' must be free of the characters U\+0085, U\+2028 and U\+2029/);
    });
  }
});

describe("control characters and depth", () => {
  for (const code of [0, 1, 0x0b, 0x0c, 0x1b, 0x1f]) {
    it(`refuses U+${code.toString(16).padStart(4, "0")}`, async () => {
      const e = await refusalOf(`${HEAD}k: a${String.fromCharCode(code)}b\n`);
      expect(e.message).toMatch(/^'workflow' must be plain text: it contains a control character/);
    });
  }

  it("tab, CR and LF are allowed", async () => {
    await expect(run(`${HEAD}k: a\tb\r\n`)).resolves.toBeDefined();
  });

  for (const [what, value] of [
    ["flow sequences", "[".repeat(30_000) + "]".repeat(30_000)],
    ["flow mappings", "{a: ".repeat(10_000) + "}".repeat(10_000)],
    ["compact sequences", "\n" + "- ".repeat(30_000) + "x"],
  ] as const) {
    it(`a stack overflow in ${what} is reported as the depth limit`, async () => {
      const e = await refusalOf(`${HEAD}k: ${value}\n`);
      expect(e.message).toMatch(/Invalid YAML: nested more than 100 levels deep$/);
    });
  }
});

describe("every refusal is the caller's: unbilled, not counted, breaker untouched", () => {
  const refusals: Array<[string, string]> = [
    ["empty input", ""],
    ["too large", `${HEAD}#${"x".repeat(70_000)}`],
    ["control character", `${HEAD}k: a\u0000b`],
    ["whitespace run", `${HEAD}k: a${RUN}  b`],
    ["Unicode line break", `${HEAD}k: a\u2028b`],
    ["error token", `${HEAD}k: ]]]`],
    ["second document", `${HEAD}---\nk: 1`],
    ["parse error", `${HEAD}k: "unclosed`],
    ["not a mapping", "just a long plain string, no keys"],
    ["duplicate key", `${HEAD}on: push`],
    ["depth", `${HEAD}k: ${"[".repeat(200)}${"]".repeat(200)}`],
    ["aliases", `${HEAD}a: &a x\nb: [${"*a,".repeat(6000)}]`],
    ["merge budget", `${HEAD}a: &a [1]\nb: &b {k: [${"x,".repeat(3000)}]}\nm: [{<<: *b}, {<<: *b}, {<<: *b}, {<<: *b}]`],
    // A quoted word from the workflow must not turn the string into our failure.
    ["key named timeout", `${HEAD}timeout: 1\ntimeout: 2`],
    ["key named like a secret", `${HEAD}AWS_SECRET_KEY: 1\nAWS_SECRET_KEY: 2`],
    ["key naming an upstream error", `${HEAD}upstream unavailable: 1\nupstream unavailable: 2`],
    ["tag naming an internal error", `${HEAD}k: !failed-to-parse x`],
    ["alias named timeout", `${HEAD}k: *timeout`],
  ];
  for (const [what, workflow] of refusals) {
    it(what, async () => {
      const error = await refusalOf(workflow);
      expect(isCapabilityRefusal(error)).toBe(true);
      expect(outcomeFromError(error)).toMatchObject({ billable: false, counts_against_capability: false });

      // Rails that keep only the string must reach the same answer.
      expect(classifyTransactionFailure(error.message)).toBe("caller_input");
      expect(outcomeFromError(new Error(error.message))).toMatchObject({
        billable: false,
        counts_against_capability: false,
      });
      expect(isUserInputError(error.message)).toBe(true);
      await recordFailure("workflow-security-audit", error.message);
      expect(getDb).not.toHaveBeenCalled();
    });
  }
});
