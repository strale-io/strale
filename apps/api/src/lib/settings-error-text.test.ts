import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { getExecutor } from "../capabilities/index.js";
import { executeWithFallback } from "./data-provider.js";
import { buildFailureAudit } from "./do/audit.js";
import { recoveryDetails } from "./errors.js";
import { outcomeFromOutput } from "./execution-outcome.js";
import { redactAuditTrail, sanitizeFailureReason } from "./sanitize.js";
import { replayedBundle } from "./solution-replay.js";
import { stepFailure } from "./solution-step-failure.js";
import {
  isSettingFailureText, namesOurSetting, SETTING_FAILURE_TEXT, SETTING_FAILURE_TEXT_NOT_CHARGED,
  stepLineWithoutSettingNames, storedBundleOutput, TOOL_SETTINGS, withoutSettingNames,
} from "./settings-error-text.js";
import { classifyTransactionFailure } from "./transaction-failure-taxonomy.js";
import { categorizeFailureReason, toLegacyCategory } from "./trust-helpers.js";

const SRC = resolve(import.meta.dirname, "..");
const call = { input: { q: "strale" }, inputSchema: { properties: { q: { type: "string" } } } };

const sourceFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? (e.name.startsWith("__") ? [] : sourceFiles(join(dir, e.name)))
    : e.name.endsWith(".ts") && !e.name.includes(".test.") ? [join(dir, e.name)] : []);
/** Source without comment lines. */
const code = (file: string) => readFileSync(file, "utf8").replace(/^\s*(?:\/\/|\/?\*).*$/gm, "");
const toolFiles = [
  ...sourceFiles(resolve(SRC, "capabilities")), ...sourceFiles(resolve(SRC, "web3-assurance")),
  resolve(SRC, "lib/eth-rpc-endpoints.ts"), resolve(SRC, "lib/serper-links.ts"), resolve(SRC, "lib/dependency-manifest.ts"),
];

/** Read by tools, but no customer's call fails for want of them. */
const NOT_A_REASON_TO_FAIL: Record<string, string> = {
  GITHUB_TOKEN: "Only raises a rate limit. The name is also the most common one in the workflow files people send.",
  DATABASE_URL: "Nothing starts without it.",
  WEB3_ASSURANCE_ENABLED: "Decides whether a route exists.",
  NODE_ENV: "Not a setting of a tool.",
};

describe("the list of settings", () => {
  it("holds every setting that a tool reads", () => {
    const read = new Map<string, string>();
    const reads = /process\.env(?:\.([A-Z][A-Z0-9_]+)|\[\s*"([A-Z][A-Z0-9_]+)"\s*\])|(?:envVar|requiredEnvVars):\s*(\[[^\]]*\]|"[A-Z][A-Z0-9_]+")/g;
    for (const file of toolFiles) {
      for (const m of code(file).matchAll(reads)) {
        for (const name of (m[1] ?? m[2] ?? m[3]!).match(/[A-Z][A-Z0-9_]+/g) ?? []) read.set(name, relative(SRC, file));
      }
    }
    expect(read.size).toBeGreaterThan(40);
    const known = new Set<string>([...TOOL_SETTINGS, ...Object.keys(NOT_A_REASON_TO_FAIL)]);
    expect([...read].filter(([name]) => !known.has(name))).toEqual([]);
  });

  it("covers every text in the tools' code that names a setting", () => {
    const names = new RegExp(`\\b(?:${TOOL_SETTINGS.join("|")})\\b`);
    const texts = toolFiles
      .flatMap((file) => [...code(file).matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)])
      .map((m) => (m[1] ?? m[2]!).replace(/\\"/g, '"'))
      .filter((t) => names.test(t) && t.includes(" "));
    expect(texts.length).toBeGreaterThan(60);
    expect(texts.filter((t) => !namesOurSetting(t))).toEqual([]);
    for (const t of texts) {
      expect(sanitizeFailureReason(t, call)).toBe(SETTING_FAILURE_TEXT_NOT_CHARGED);
      expect(sanitizeFailureReason(t)).toBe(SETTING_FAILURE_TEXT);
    }
  });
});

it("no wallet check says in its answer which setting it lacks", () => {
  const names = new RegExp(`\\b(?:${TOOL_SETTINGS.join("|")})\\b`);
  const notes = sourceFiles(resolve(SRC, "web3-assurance/evaluators")).flatMap((file) => [...code(file).matchAll(/\bnote:\s*([^\n]*(?:\n\s+["`+][^\n]*)*)/g)].map((m) => m[1]!));
  expect(notes.length).toBeGreaterThan(10);
  expect(notes.filter((note) => names.test(note) || /_\*/.test(note))).toEqual([]);
});

describe("what the customer reads", () => {
  it("is a plain sentence, with the charge only for the call's own caller", () => {
    expect(sanitizeFailureReason("SERPER_API_KEY is required. Sign up at https://serper.dev (free tier: 2,500 queries/month).", call))
      .toBe("This tool isn't available right now. This isn't caused by your input, and you were not charged.");
    expect(sanitizeFailureReason("SERPER_API_KEY is not set, so Google cannot be searched."))
      .toBe("This tool isn't available right now. This isn't caused by your input.");
    expect(sanitizeFailureReason("OpenRegister rejected the API key (HTTP 401).", call)).toBe(SETTING_FAILURE_TEXT_NOT_CHARGED);
  });

  it("reads the same when it is sanitised again, so a receipt and its row agree", () => {
    for (const text of [SETTING_FAILURE_TEXT, SETTING_FAILURE_TEXT_NOT_CHARGED]) {
      expect(sanitizeFailureReason(text)).toBe(text);
      expect(sanitizeFailureReason(text, call)).toBe(text);
    }
  });

  it("leaves a fault in the caller's own file alone when it quotes one of these names", () => {
    for (const text of [
      `'workflow' must be valid YAML: duplicated mapping key "SERPER_API_KEY"`,
      `Bad token: "- ANTHROPIC_API_KEY: x...`,
      "must have required property 'BROWSERLESS_URL'",
      "'code' must not be empty.",
      "GITHUB_TOKEN is used twice.",
    ]) {
      expect(withoutSettingNames(text)).toBe(text);
      expect(isSettingFailureText(sanitizeFailureReason(text, call))).toBe(false);
    }
    // A quotation that never closes hides nothing, unless the text was cut.
    expect(namesOurSetting('The 5" screen needs SERPER_API_KEY')).toBe(true);
    // An apostrophe opens no quotation.
    expect(namesOurSetting("The tool isn't set up: it's missing SERPER_API_KEY, isn't it")).toBe(true);
  });
});

describe("a tool that repeats the caller's text without quotes", () => {
  const input = { json: "{\"json\":SERPER_API_KEY=abc}" };
  const jsonCall = { input, inputSchema: { properties: { json: { type: "string" } } } };

  it("json-repair does not blame us for the caller's own file, live, in the audit or read back", async () => {
    await import("../capabilities/json-repair.js");
    const raw = await getExecutor("json-repair")!(input).then(() => "", (err: Error) => err.message);
    expect(raw).toContain("SERPER_API_KEY=abc");
    const shown = sanitizeFailureReason(raw, jsonCall);
    expect(shown).toMatch(/^Could not fully repair the JSON\..*“SERPER_API_KEY”=abc/);
    const audit = buildFailureAudit({
      transactionId: "t", startTime: Date.now(), executionInput: input, errorMessage: raw, executionMode: "sync",
      capability: { slug: "json-repair", transparencyTag: "algorithmic" } as never,
    });
    for (const again of [sanitizeFailureReason(shown), (redactAuditTrail(audit) as { error_message: string }).error_message]) expect(again).toBe(shown);
    expect(stepFailure("json-repair", new Error(raw), { input }).details.error).toMatch(/^Could not fully repair/);
  });

  it.each([
    ["Unknown currency: SERPER_API_KEY.", { from: "SERPER_API_KEY" }],
    ['Cannot read "a" b" SERPER_API_KEY here', { text: '"a" b" SERPER_API_KEY here' }],
    ["Cannot read `` SERPER_API_KEY`", { text: "`` SERPER_API_KEY`" }],
    ["No page called rejected the API key", { title: "rejected the API key" }],
  ])("%s", (text, sent) => {
    expect(isSettingFailureText(sanitizeFailureReason(text, { input: sent, inputSchema: null }))).toBe(false);
    // The same words that the caller did not send are ours.
    expect(isSettingFailureText(sanitizeFailureReason(text, call))).toBe(true);
  });
});

describe("it still counts as our failure", () => {
  it.each([SETTING_FAILURE_TEXT, SETTING_FAILURE_TEXT_NOT_CHARGED, "SERPER_API_KEY is required."])("%s", (text) => {
    expect(classifyTransactionFailure(text)).toBe("config");
    expect(categorizeFailureReason(text)).toBe("dependency_missing");
    expect(toLegacyCategory(categorizeFailureReason(text))).toBe("external_service");
  });

  it("a failed step counts the same with the customer's text as with the raw one", () => {
    const outcome = (error: string) => ({ ...outcomeFromOutput("google-search", { error }), error_message: null });
    expect(outcome(SETTING_FAILURE_TEXT)).toEqual(outcome("SERPER_API_KEY is required."));
    expect(outcome(SETTING_FAILURE_TEXT)).toMatchObject({ success: false, billable: false });
  });

  it("does not tell the caller to correct the input", () => {
    const details = recoveryDetails("execution_failed", "", { error: SETTING_FAILURE_TEXT_NOT_CHARGED });
    expect(details).toMatchObject({ retryable: true, next_step: expect.any(String) });
    expect(details).not.toHaveProperty("fix");
  });
});

describe("an answer from a second source", () => {
  const chain = (first: string) => ({
    capabilitySlug: "swiss-company-data",
    providers: [
      { id: "a", name: "a", type: "api" as const, fetch: async () => { throw new Error(first); } },
      { id: "b", name: "b", type: "api" as const, fetch: async () => ({ output: {}, provenance: { source: "b", fetched_at: "2026-12-31T00:00:00Z" } }) },
    ],
  }) as unknown as Parameters<typeof executeWithFallback>[0];

  it("says why the first one was passed over without naming a setting", async () => {
    const reason = async (first: string) => ((await executeWithFallback(chain(first), {})).provenance as unknown as Record<string, unknown>).fallback_reason;
    expect(await reason("ZEFIX_USERNAME and ZEFIX_PASSWORD are required.")).toBe("The source before this one wasn't available.");
    expect(await reason("HTTP 503")).toBe("HTTP 503");
  });
});

describe("bundles", () => {
  it("a run that a gate stopped is replayed with the gate's sentence and without the setting", () => {
    const reason = "test-register gave no result (COMPANIES_HOUSE_API_KEY is required), so the remaining checks were not run. You were not charged.";
    const shown = reason.replace("COMPANIES_HOUSE_API_KEY is required", "This tool isn't available right now. This isn't caused by your input");
    const prior = {
      id: "t", status: "completed", error: null, priceCents: 0, latencyMs: 10, provenance: null,
      output: { "test-register": { error: "COMPANIES_HOUSE_API_KEY is required" }, "test-vat": { skipped: true, reason: `Not run — ${reason}` } },
    };
    const gated = { stopped_at: "test-register", reason, charged: false };
    for (const answer of [{ status: "completed", refund_reason: reason, errors: [], gated }, undefined]) {
      const replay = replayedBundle(prior, redactAuditTrail({ refunded: true, stepsFailed: 1, ...(answer ? { answer } : {}) }), "uk-check", []);
      expect(replay.result.gated?.reason).toBe(shown);
      expect(JSON.stringify(replay)).not.toContain("COMPANIES_HOUSE");
    }
  });

  const raw = "COMPANIES_HOUSE_API_KEY is required. Register for free at https://developer.company-information.service.gov.uk/";

  it("a step's advice names no setting, however long the text is", () => {
    expect(stepFailure("uk-company-data", new Error(raw)).details.error).toBe(SETTING_FAILURE_TEXT);
    expect(stepFailure("uk-company-data", new Error(`${"x".repeat(190)} ${raw}`)).details.error).toBe(SETTING_FAILURE_TEXT);
  });

  it("a line of a stored run keeps the slug and loses the setting", () => {
    expect(stepLineWithoutSettingNames(`uk-company-data: ${raw}`)).toBe(`uk-company-data: ${SETTING_FAILURE_TEXT}`);
    expect(stepLineWithoutSettingNames("uk-company-data: timed out")).toBe("uk-company-data: timed out");
  });

  it("an old stored answer is shown without the setting, and nothing else in it changes", () => {
    const steps = {
      "uk-company-data": { error: raw },
      "code-review": { answer: "Move ANTHROPIC_API_KEY out of the file.", error: null },
      "vat-validate": { valid: false, error: "not found" },
      odd: null,
    };
    const shown = { ...steps, "uk-company-data": { error: SETTING_FAILURE_TEXT } };
    expect(storedBundleOutput(steps)).toEqual(shown);
    expect(storedBundleOutput({ steps, errors: [`uk-company-data: ${raw}`, 3] }))
      .toEqual({ steps: shown, errors: [`uk-company-data: ${SETTING_FAILURE_TEXT}`, 3] });
    for (const other of [null, undefined, "text", [raw]]) expect(storedBundleOutput(other)).toEqual(other);
  });

  it("a repeated key gets the run without the setting in any part", () => {
    const prior = {
      id: "t", status: "completed", output: { "uk-company-data": { error: raw }, "vat-validate": { valid: true } },
      error: null, priceCents: 50, latencyMs: 10, provenance: null,
    };
    const audit = redactAuditTrail({
      steps: [{ capabilitySlug: "uk-company-data", status: "failed", error: raw }], stepsFailed: 1, refunded: false,
      answer: { status: "partial", refund_reason: null, errors: [{ capability_slug: "uk-company-data", error: raw }] },
    });
    const replay = JSON.stringify(replayedBundle(prior, audit, "uk-check", []));
    expect(replay).toContain(SETTING_FAILURE_TEXT);
    expect(replay).not.toContain("COMPANIES_HOUSE");
    expect(replay).not.toContain("not charged");
  });
});
