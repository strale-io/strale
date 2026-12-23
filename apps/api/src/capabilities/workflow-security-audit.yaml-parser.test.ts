/**
 * `workflow-security-audit` parses with the `yaml` package and checks the node
 * tree before converting it (PR #1259, 2026-12-22). The js-yaml version had to
 * replace `Array.prototype.toString` in the shared server process to stop a
 * list-as-key join; this one patches nothing. Also pins the YAML 1.2 reading
 * and what the tree check refuses.
 *
 * Fail-before receipt:
 * archive/receipts/2026-12-22-test-run-wsa-yaml-parser-fail-before.json.
 */

import { describe, expect, it } from "vitest";
import "./workflow-security-audit.js";
import { getExecutor } from "./index.js";

type Finding = { severity: string; category: string; location: string; description: string };
type Output = { risk_level: string; findings: Finding[] };

const run = async (workflow: string) =>
  ((await getExecutor("workflow-security-audit")!({ workflow })) as { output: Output }).output;

const job = ["jobs:", "  a:", "    runs-on: ubuntu-latest", "    steps:"];
const doc = (...lines: string[]) => ["name: x", "permissions: {}", ...lines].join("\n");

/** Refused as invalid input, quickly. */
async function refused(workflow: string, why: RegExp) {
  const started = performance.now();
  await expect(run(workflow)).rejects.toThrow(why);
  await expect(run(workflow)).rejects.toThrow(/^'workflow' must be valid YAML\. Invalid YAML: /);
  expect(performance.now() - started).toBeLessThan(2000);
}

describe("no global prototype is patched", () => {
  const typedArray = Object.getPrototypeOf(Uint8Array.prototype) as object;
  for (const [what, proto] of [["Array", Array.prototype], ["TypedArray", typedArray]] as const) {
    it(`${what}.prototype.toString is not assigned during or after a call`, async () => {
      const original = Object.getOwnPropertyDescriptor(proto, "toString")!;
      let writes = 0;
      Object.defineProperty(proto, "toString", {
        configurable: true,
        get: () => original.value,
        set: () => {
          writes++;
        },
      });
      try {
        await run(doc("on: [push]", ...job, "      - run: ls"));
        await refused(doc("on: [push]", "l: &l [a, b]", "m:", "  *l : 1"), /a list cannot be used as a mapping key/);
      } finally {
        Object.defineProperty(proto, "toString", original);
      }
      expect(writes).toBe(0);
      expect(Object.getOwnPropertyDescriptor(proto, "toString")).toEqual(original);
    });
  }
});

describe("YAML 1.2, as GitHub reads a workflow", () => {
  for (const directive of [[], ["%YAML 1.1", "---"]]) {
    it(`'on' is a string key${directive.length ? " even under %YAML 1.1" : ""}`, async () => {
      const out = await run([...directive, doc("on: pull_request_target", ...job, "      - run: ls")].join("\n"));
      expect(out.findings.map((f) => f.location)).toContain("on.pull_request_target");
    });
  }

  it("yes stays a string; true and 7 do not become names", async () => {
    const steps = ["yes", "true", "7"].flatMap((name) => [`      - name: ${name}`, "        uses: a/b@main"]);
    const out = await run(doc("on: [push]", ...job, ...steps));
    const names = out.findings.filter((f) => f.category === "action_pinning").map((f) => f.description.split('"')[1]);
    expect(names).toEqual(["yes", "step 2", "step 3"]);
  });

  it("<< merges a list of mappings; a written key wins over a merged one", async () => {
    const out = await run(
      doc(
        "on: [push]",
        "a: &a { permissions: write-all }",
        "b: &b { runs-on: self-hosted }",
        "jobs:",
        "  j:",
        "    <<: [*a, *b]",
        "    permissions: read-all",
      ),
    );
    expect(out.findings.map((f) => [f.severity, f.category])).toEqual([
      ["medium", "permissions_scope"],
      ["medium", "runner_security"],
    ]);
  });
});

describe("what the tree check refuses", () => {
  it("repeated keys, including 1 and \"1\"", async () => {
    await refused(doc("on: [push]", "on: [push]"), /duplicated mapping key "on"/);
    await refused(doc("on: [push]", "m: { 1: a, \"1\": b }"), /duplicated mapping key "1"/);
  });

  it("a mapping as a key, written or aliased", async () => {
    await refused(doc("on: [push]", "? { a: 1 }", ": 2"), /a mapping cannot be used as a mapping key/);
    await refused(doc("on: [push]", "k: &k { a: 1 }", "m: { *k : 2 }"), /a mapping cannot be used as a mapping key/);
  });

  it("tags that would build other object types, a second document, a missing anchor", async () => {
    await refused(doc("on: [push]", "a: !!binary aGVsbG8="), /binary/);
    await refused(doc("on: [push]", "a: !custom x"), /custom/);
    await expect(run(doc("on: [push]", "---", "b: 1"))).rejects.toThrow(/^'workflow' must be a single YAML document\.$/);
    await refused(doc("on: [push]", "a: *nothing"), /unresolved alias/);
  });

  it("a merge of a mapping into itself", async () => {
    await refused(doc("on: [push]", "a: &a", "  b:", "    <<: *a"), /refers to its own mapping/);
    await refused(doc("on: [push]", "a: &a", "  l: &l [*a]", "  b:", "    <<: *l"), /maxTotalMergeKeys/);
  });

  it("21,000 aliases: converting them took 4.8 s", async () => {
    await refused(doc("on: [push]", "a: &a x", `b: [${Array(21_000).fill("*a").join(",")}]`), /anchors and aliases/);
  });

  it("merge expansion that doubles at each level", async () => {
    const lines = ["on: [push]", "a0: &a0 { k: 1 }"];
    for (let i = 1; i <= 40; i++) lines.push(`a${i}: &a${i} { <<: [*a${i - 1}, *a${i - 1}] }`);
    await refused(doc(...lines), /maxTotalMergeKeys/);
  });

  it("one large value merged many times", async () => {
    const lines = ["on: [push]", `b: &b { k: [${Array(2000).fill("x").join(",")}] }`, "m:"];
    for (let i = 0; i < 1000; i++) lines.push("  - <<: *b");
    await refused(doc(...lines), /maxTotalMergeKeys/);
  });

  it("thousands of levels of nesting", async () => {
    await refused(doc("on: [push]", `a: ${"[".repeat(30_000)}${"]".repeat(30_000)}`), /./);
  });
});
