import { registerCapability, type CapabilityInput } from "./index.js";
import { Composer, isAlias, isMap, isNode, isScalar, isSeq, Parser, Scalar, visit, type Alias, type Document, type Node, type Pair } from "yaml";
import { ResourceLimitError } from "../lib/resource-limits.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";

/**
 * Audits GitHub Actions workflow YAML for supply chain security risks.
 * Pure computation — no external API calls. Catches:
 * - Unpinned actions (mutable tags instead of commit SHAs)
 * - Overly broad permissions
 * - Secret exposure in untrusted contexts
 * - Third-party actions from unverified publishers
 * - Dangerous patterns (pull_request_target, workflow_dispatch with code checkout)
 *
 * Bounded work and output on hostile input (PR #1259 reviews, 2026-12-22).
 * An alias resolves to the same object rather than a copy, so a few hundred
 * bytes can reference megabytes, and anything that stringifies or re-walks
 * those references pays for all of them. So:
 *   - input over MAX_WORKFLOW_BYTES is refused before parsing;
 *   - line breaks are normalised to LF, because `yaml` does not treat a lone CR
 *     as one and a comment would swallow the line after it;
 *   - control characters other than tab and LF are refused, and so are U+0085,
 *     U+2028 and U+2029, which GitHub's parser reads as line breaks and `yaml`
 *     does not;
 *   - a run of more than MAX_WHITESPACE_RUN spaces or tabs is refused: `yaml`'s
 *     scalar folding (`foldLines`) takes run length times scalar length, which
 *     was 10 s for 62,000 spaces;
 *   - parsing stops at the first error (`parseStrict`), so input that is wrong
 *     on every line does not collect tens of thousands of errors;
 *   - every refusal is a caller-input refusal (`inputError`), so it is not
 *     billed and counts neither against the capability nor its circuit breaker;
 *   - the parsed tree is checked before it is converted to objects
 *     (`loadWorkflow`): no list or mapping as a key, bounded nesting, anchors,
 *     aliases and merge-key expansion;
 *   - only strings from the YAML are ever interpolated into the output, each
 *     clipped to MAX_ECHO_CHARS (`clip`);
 *   - an aliased job, step list, env map or permissions map is audited once per
 *     role, under the first location that reaches it;
 *   - `uses` and `run` strings are analysed once each (memoised);
 *   - at most MAX_STEPS_AUDITED steps are walked;
 *   - at most MAX_FINDINGS findings and MAX_FINDINGS_BYTES bytes of them are
 *     returned, most severe first, while every detected finding is counted.
 *
 * Risk level: computed over every finding DETECTED, returned or not. If the
 * step cap left steps unexamined, `incomplete` is true and the level is
 * "critical" when a critical finding was seen and "unknown" otherwise, because
 * an unexamined step could hold a critical one.
 * Tests: workflow-security-audit.alias-bomb.test.ts, .hostile.test.ts,
 * .yaml-parser.test.ts and .input-limits.test.ts.
 */

/** 64 KB. Real workflows are a few KB; GitHub's own limit on a file is far above any we need. */
export const MAX_WORKFLOW_BYTES = 64 * 1024;
/**
 * Consecutive spaces or tabs. The longest run in 37 real workflow-like files was
 * 18. At this bound the library's folding costs under 0.1 s on a full-size input.
 */
export const MAX_WHITESPACE_RUN = 100;
/** The lookbehind tries each run once; without it this check is itself quadratic. */
const LONG_WHITESPACE_RE = new RegExp(`(?<![ \t])[ \t]{${MAX_WHITESPACE_RUN + 1}}`);
/** C0 control characters other than tab (09) and LF (0A). CR is normalised first. */
const CONTROL_CHAR_RE = /[\x00-\x08\x0B-\x1F]/;
/**
 * Line breaks to YamlDotNet (actions/runner) and go-yaml v3, ordinary characters
 * to `yaml`: after one, a comment here would swallow a line GitHub reads.
 */
const UNICODE_LINE_BREAK_RE = /[\u0085\u2028\u2029]/;
/** Steps walked across all jobs. */
export const MAX_STEPS_AUDITED = 2000;
/** Findings returned. */
export const MAX_FINDINGS = 500;
/** Serialised size of the returned findings. */
export const MAX_FINDINGS_BYTES = 768 * 1024;
/** Characters of any one workflow string echoed into the output. */
export const MAX_ECHO_CHARS = 200;

/** A workflow string as it appears in output: never longer than MAX_ECHO_CHARS. */
function clip(value: string, max: number = MAX_ECHO_CHARS): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

const asString = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Nesting of lists and mappings. Real workflows reach 6 to 8. */
export const MAX_DEPTH = 100;
/**
 * Anchors plus aliases. The library resolves each alias by scanning the list of
 * both, so its conversion is quadratic in this number: 21,000 aliases, which fit
 * in 64 KB, took 4.8 s, and 10,000 took 1.4 s.
 */
export const MAX_ANCHOR_NODES = 5_000;
/** Nodes converted again because `<<` copies its source each time. */
export const MAX_MERGE_NODES = 10_000;

/** A `<<` key, recognised the way the library's own conversion recognises it. */
function isMergeKey(key: unknown): boolean {
  if (!isScalar(key)) return false;
  return typeof key.value === "symbol" || (key.value === "<<" && (!key.type || key.type === Scalar.PLAIN));
}

/**
 * Refuses, on the node tree, everything that would make converting it to objects
 * expensive or lossy. Throws; returns nothing.
 *
 *   - A list or mapping used as a key (also through an alias). Converting one
 *     serialises it into a new string for every such key.
 *   - A repeated key. The library's own check (`uniqueKeys`) compares every key
 *     with every other and treats `1` and `"1"` as different, then lets one
 *     overwrite the other. This one is linear and compares the resulting
 *     property names, which refuses what js-yaml refused. `<<` may repeat, and
 *     a written key may override a merged one.
 *   - More than MAX_DEPTH levels, MAX_ANCHOR_NODES anchors and aliases, or
 *     MAX_MERGE_NODES nodes of `<<` expansion.
 */
function checkTree(doc: Document.Parsed): void {
  const anchors = new Map<string, Node>();
  const targets = new Map<Alias, Node>();
  const sizes = new Map<unknown, number>();
  let anchorNodes = 0;
  let merged = 0;

  const deref = (node: unknown): unknown => (isAlias(node) ? targets.get(node) : node);

  /** Nodes converted for `node`. An alias costs one: its target is reused. */
  const size = (node: unknown): number => {
    if (!isMap(node) && !isSeq(node)) return 1;
    const known = sizes.get(node);
    if (known !== undefined) return known;
    // A merge that leads back to a node still being counted never ends.
    sizes.set(node, Infinity);
    let n = 1;
    for (const item of node.items as unknown[]) {
      if (isSeq(node)) n += size(item);
      else {
        const { key, value } = item as Pair;
        n += isMergeKey(key) ? mergeSize(value) : size(key) + size(value);
      }
    }
    sizes.set(node, n);
    return n;
  };
  /** Nodes converted by `<<: value`: one mapping, or each in a list of them. */
  const mergeSize = (value: unknown): number => {
    const source = deref(value);
    return isSeq(source) ? source.items.reduce<number>((n, item) => n + size(deref(item)), 0) : size(source);
  };

  visit(doc, {
    // Document order, so an alias meets the latest anchor of its name before it.
    Node: (_key, node, path) => {
      if (isAlias(node) || node.anchor) {
        if (++anchorNodes > MAX_ANCHOR_NODES) throw new Error(`more than ${MAX_ANCHOR_NODES} anchors and aliases`);
      }
      if (isAlias(node)) {
        const target = anchors.get(node.source);
        if (!target) throw new Error(`unresolved alias: ${node.source}`);
        targets.set(node, target);
        return;
      }
      if (node.anchor) anchors.set(node.anchor, node);
      if ((isMap(node) || isSeq(node)) && path.filter((p) => isMap(p) || isSeq(p)).length >= MAX_DEPTH) {
        throw new Error(`nested more than ${MAX_DEPTH} levels deep`);
      }
      if (!isMap(node)) return;
      const names = new Set<string>();
      for (const { key, value } of node.items) {
        // The key has not been visited yet, so resolve an alias by name here.
        const k = isAlias(key) ? anchors.get(key.source) : key;
        if (isSeq(k)) throw new Error("a list cannot be used as a mapping key");
        if (isMap(k)) throw new Error("a mapping cannot be used as a mapping key");
        if (isMergeKey(key)) {
          // Merging a mapping into itself would never finish converting.
          const own = [...path, node] as unknown[];
          const sources = isAlias(value) ? [anchors.get(value.source)] : isSeq(value) ? value.items : [value];
          for (const s of sources) {
            const source = isAlias(s) ? anchors.get(s.source) : s;
            if (isNode(source) && own.includes(source)) throw new Error("a merge key refers to its own mapping");
          }
          continue;
        }
        const scalar = isScalar(k) ? k.value : k;
        const name = scalar === null || scalar === undefined ? "" : String(scalar);
        if (names.has(name)) throw new Error(`duplicated mapping key "${clip(name)}"`);
        names.add(name);
      }
    },
  });

  // Second pass: every alias now has its target.
  visit(doc, {
    Pair: (_key, pair) => {
      if (!isMergeKey(pair.key)) return;
      merged += mergeSize(pair.value);
      if (merged > MAX_MERGE_NODES) {
        throw new Error(`merge keys expand to more than ${MAX_MERGE_NODES} nodes (maxTotalMergeKeys)`);
      }
    },
  });
}

const SECOND_DOCUMENT = "more than one YAML document";

/** The composer's error callback: `onError` is not part of the library's typed surface. */
type OnError = (source: unknown, code: string, message: string, warning?: boolean) => void;

/**
 * What `parseDocument` does, stopping at the first error. It has no option for
 * that, and collecting an error per line of a 64 KB input took up to 0.7 s.
 * Errors reach the composer two ways: as `error` tokens from the CST parser, and
 * through its `onError` callback, which is replaced here. Should a later version
 * stop calling it, the caller's check of `doc.errors` still refuses the input.
 */
function parseStrict(text: string, options: ConstructorParameters<typeof Composer>[0]): Document.Parsed {
  const composer = new Composer(options);
  let failure: Error | undefined;
  // The first one wins: the library catches a throw and reports it again.
  const fail = (message: string): never => {
    failure ??= new Error(message);
    throw failure;
  };
  const internals = composer as unknown as { onError: OnError };
  internals.onError = (_source, code, message, warning) => {
    // The one warning that refuses is failed on like an error. The others were
    // ignored, and a file of unknown directives raises one per line.
    if (!warning || code === "TAG_RESOLVE_FAILED") fail(message);
  };

  const docs: Document.Parsed[] = [];
  for (const token of new Parser().parse(text)) {
    if (token.type === "error") {
      fail(token.source ? `${token.message}: ${JSON.stringify(token.source)}` : token.message);
    }
    for (const doc of composer.next(token)) docs.push(doc);
  }
  for (const doc of composer.end(true, text.length)) docs.push(doc);
  if (docs.length > 1) fail(SECOND_DOCUMENT);
  return docs[0]!;
}

/**
 * One YAML 1.2 document as plain objects, throwing on anything refused.
 *
 *   - `schema: "core"` keeps YAML 1.2 even under a `%YAML 1.1` directive, so
 *     `on:` is the string "on" and `yes` is not a boolean. `merge` keeps `<<`.
 *   - `resolveKnownTags: false` with the warning check below refuses `!!binary`,
 *     `!!set`, custom tags and the like instead of building other object types.
 *   - `maxAliasCount: -1` turns off the library's alias counter. Aliases share
 *     one object, so they expand nothing; the counter would refuse an anchor
 *     reused over 100 times, and counting walks the whole document per alias.
 *     `checkTree` bounds anchors, aliases and merge expansion instead.
 */
function loadWorkflow(text: string): unknown {
  const doc = parseStrict(text, {
    schema: "core",
    merge: true,
    uniqueKeys: false, // checkTree does this
    resolveKnownTags: false,
    logLevel: "error",
  });
  const problem = doc.errors[0] ?? doc.warnings.find((w) => w.code === "TAG_RESOLVE_FAILED");
  if (problem) throw new Error(problem.message);
  checkTree(doc);
  return doc.toJS({ maxAliasCount: -1 });
}

/**
 * A refusal of the caller's input, returned for the caller to throw. The message opens with the quoted field name
 * (the house style `lib/capability-refusal.ts` recognises), because the circuit
 * breaker and the failure records keep only the string.
 */
function inputError(message: string): Error {
  return inputRefusal(message, "workflow", "Send one GitHub Actions workflow file as plain YAML in 'workflow'.");
}

const YAML_REFUSAL = "'workflow' must be valid YAML. Invalid YAML: ";

/**
 * A refusal for anything `loadWorkflow` threw. The parser's reason can quote the
 * workflow (a key, a tag, an alias name), and a quoted word such as "timeout" or
 * an env-var name would have the string classifier read it as our failure. When
 * that happens the reason is left out.
 */
function yamlRefusal(error: unknown): Error {
  if (error instanceof Error && error.message === SECOND_DOCUMENT) {
    return inputError("'workflow' must be a single YAML document.");
  }
  const reason =
    error instanceof RangeError || (error instanceof Error && error.message.includes("Maximum call stack"))
      ? `nested more than ${MAX_DEPTH} levels deep`
      : clip(error instanceof Error ? error.message : String(error), 1000);
  const message = YAML_REFUSAL + reason;
  return inputError(
    classifyTransactionFailure(message) === "caller_input"
      ? message
      : `${YAML_REFUSAL}the document could not be parsed.`,
  );
}

registerCapability("workflow-security-audit", async (input: CapabilityInput) => {
  const raw = (input.workflow as string) ?? (input.yaml as string) ?? (input.content as string) ?? (input.task as string) ?? "";
  // Before trim and before parse: the cap is what keeps the parser's own work bounded.
  if (typeof raw === "string") {
    const bytes = Buffer.byteLength(raw, "utf8");
    if (bytes > MAX_WORKFLOW_BYTES) {
      throw new ResourceLimitError(
        `'workflow' must be 64 KB (0.0625MB or less); received ${Math.ceil(bytes / 1024)} KB. ` +
          "Audit one workflow file per call.",
      );
    }
  }
  // CRLF and lone CR become LF, as GitHub reads them. After the byte cap, which
  // applies to the input as sent.
  const workflow = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim() : "";
  if (!workflow || workflow.length < 20) {
    throw inputError("'workflow' is required. Provide GitHub Actions workflow YAML content.");
  }
  // Both before the parser sees the text.
  if (CONTROL_CHAR_RE.test(workflow)) {
    throw inputError("'workflow' must be plain text: it contains a control character other than tab or newline.");
  }
  if (UNICODE_LINE_BREAK_RE.test(workflow)) {
    throw inputError(
      "'workflow' must be free of the characters U+0085, U+2028 and U+2029: GitHub reads them as line breaks. " +
        "Replace them with newlines.",
    );
  }
  if (LONG_WHITESPACE_RE.test(workflow)) {
    throw inputError(`'workflow' must be free of runs of more than ${MAX_WHITESPACE_RUN} spaces or tabs.`);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = loadWorkflow(workflow) as Record<string, unknown>;
  } catch (e) {
    throw yamlRefusal(e);
  }

  if (!parsed || typeof parsed !== "object") {
    throw inputError("'workflow' must be a YAML mapping with a 'jobs' key.");
  }

  const findings = new Findings();
  // One set per role: a map first seen as `env` is still checked when it is
  // reused as `permissions`.
  const seenPermissions = new WeakSet<object>();
  const seenJobs = new WeakSet<object>();
  const seenStepLists = new WeakSet<object>();
  const seenEnv = new WeakSet<object>();
  /** True the first time an object is reached in a role; aliases reach the same object again. */
  const firstVisit = (seen: WeakSet<object>, v: unknown): boolean => {
    if (!v || typeof v !== "object") return true;
    if (seen.has(v)) return false;
    seen.add(v);
    return true;
  };
  const usesMemo = new Map<string, UsesAnalysis>();
  const runnerMemo = new WeakMap<unknown[], boolean>();
  const runMemo = new Map<string, RunAnalysis>();
  const secretUseMemo = new Map<string, SecretUse>();
  const seenValues = new WeakSet<object>();
  /** One finding for each place that hands on every secret; a shared map counts once. */
  const checkWholeContext = (value: unknown, location: string, subject: string): void => {
    if (passesAllSecrets(value, secretUseMemo, seenValues)) findings.push(wholeContextFinding(location, subject));
  };
  let stepsAudited = 0;
  let stepCapHit = false;

  // Check top-level permissions
  if (firstVisit(seenPermissions, parsed.permissions)) checkPermissions(parsed.permissions, "workflow", findings);

  checkWholeContext(parsed.env, "env", "The workflow env");

  // Check each job
  const jobs = (parsed.jobs ?? {}) as Record<string, Record<string, unknown>>;
  for (const [rawJobName, job] of Object.entries(jobs)) {
    if (!job || typeof job !== "object") continue;
    if (!firstVisit(seenJobs, job)) continue;
    const jobName = clip(rawJobName);

    // Job-level permissions
    if (firstVisit(seenPermissions, job.permissions)) checkPermissions(job.permissions, `jobs.${jobName}`, findings);

    // Runner
    checkRunner(job["runs-on"], jobName, findings, runnerMemo);

    // A job may call a reusable workflow instead of running steps.
    if (job.uses) {
      checkActionRef(job.uses, `jobs.${jobName}.uses`, jobName, findings, usesMemo, {
        inheritsSecrets: job.secrets === "inherit",
      });
    }
    for (const field of ["env", "with", "secrets"] as const) {
      checkWholeContext(job[field], `jobs.${jobName}.${field}`, `Job "${jobName}" ${field}`);
    }

    // Steps. After the step cap, later jobs still get the two checks above.
    const steps = (job.steps ?? []) as Array<Record<string, unknown>>;
    if (stepCapHit || !firstVisit(seenStepLists, steps) || !Array.isArray(steps)) continue;
    for (let i = 0; i < steps.length; i++) {
      if (stepsAudited >= MAX_STEPS_AUDITED) {
        stepCapHit = true;
        break;
      }
      stepsAudited++;
      const step = steps[i];
      if (!step) continue;
      const stepId = clip(asString(step.name) ?? asString(step.id) ?? `step ${i + 1}`);
      const location = `jobs.${jobName}.steps[${i}]`;

      // Check action references
      if (step.uses) {
        checkActionRef(step.uses, location, stepId, findings, usesMemo);
      }

      // Check for secret usage in run steps
      if (step.run && typeof step.run === "string") {
        checkSecretUsage(step.run, location, stepId, findings, runMemo);
      }

      checkWholeContext([step.run, step.env, step.with], location, `Step "${stepId}"`);

      // Check environment variable secret exposure
      if (step.env && typeof step.env === "object" && firstVisit(seenEnv, step.env)) {
        checkEnvSecrets(step.env as Record<string, unknown>, location, stepId, findings, secretUseMemo);
      }
    }
  }

  // Check triggers for dangerous patterns. Running last only fixes their place
  // in the output: Findings keeps room by severity, not by arrival.
  checkTriggers(parsed.on ?? parsed.true, findings);

  const list = findings.select();
  const { counts, total } = findings;
  const incomplete = stepCapHit;
  const truncated = incomplete || list.length < total;
  const detected = counts.critical > 0 ? "critical" : counts.high > 0 ? "high" : counts.medium > 0 ? "medium" : "low";
  const riskLevel = incomplete && detected !== "critical" ? "unknown" : detected;

  const reasons: string[] = [];
  if (stepCapHit) {
    reasons.push(`Stopped after ${MAX_STEPS_AUDITED} steps; later steps were not audited.`);
  }
  if (list.length < total) {
    reasons.push(`Returned the ${list.length} most severe of ${total} findings.`);
  }

  return {
    output: {
      risk_level: riskLevel,
      findings_count: list.length,
      findings: list,
      summary: { ...counts },
      checks_performed: [
        "action_pinning",
        "permissions_scope",
        "secret_exposure",
        "trusted_publishers",
        "dangerous_triggers",
        "runner_security",
      ],
      truncated,
      ...(truncated ? { truncation_reason: reasons.join(" ") } : {}),
      incomplete,
      steps_audited: stepsAudited,
    },
    provenance: { source: "static-analysis", fetched_at: new Date().toISOString() },
  };
});

// ─── Types ──────────────────────────────────────────────────────────────────

type Severity = "critical" | "high" | "medium" | "low" | "info";
/** Most severe first: the order findings claim room in the output. */
const SEVERITIES: readonly Severity[] = ["critical", "high", "medium", "low", "info"];

interface Finding {
  severity: Severity;
  category: string;
  location: string;
  description: string;
  recommendation: string;
}

/**
 * Counts every finding and keeps up to MAX_FINDINGS of each severity, so low
 * findings can never push out a critical one, whatever order they arrive in.
 */
class Findings {
  readonly counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  total = 0;
  private readonly kept: Record<Severity, Array<{ at: number; finding: Finding }>> = {
    critical: [], high: [], medium: [], low: [], info: [],
  };

  /** `copies` identical occurrences; `build` runs only for those there is room to keep. */
  add(severity: Severity, build: () => Omit<Finding, "severity">, copies = 1): void {
    this.counts[severity] += copies;
    const bucket = this.kept[severity];
    const n = Math.min(copies, MAX_FINDINGS - bucket.length);
    if (n > 0) {
      const finding = { severity, ...build() };
      for (let i = 0; i < n; i++) bucket.push({ at: this.total + i, finding });
    }
    this.total += copies;
  }

  push(f: Finding): void {
    const { severity, ...rest } = f;
    this.add(severity, () => rest);
  }

  /** The most severe findings that fit both caps, in the order they were detected. */
  select(): Finding[] {
    const chosen: Array<{ at: number; finding: Finding }> = [];
    let bytes = 0;
    fill: for (const severity of SEVERITIES) {
      for (const entry of this.kept[severity]) {
        bytes += Buffer.byteLength(JSON.stringify(entry.finding), "utf8") + 1;
        if (chosen.length >= MAX_FINDINGS || bytes > MAX_FINDINGS_BYTES) break fill;
        chosen.push(entry);
      }
    }
    return chosen.sort((a, b) => a.at - b.at).map((e) => e.finding);
  }
}

// ─── Trusted action publishers ──────────────────────────────────────────────

const TRUSTED_PUBLISHERS = new Set([
  "actions",           // GitHub official
  "github",            // GitHub official
  "docker",            // Docker official
  "aws-actions",       // AWS official
  "azure",             // Azure official
  "google-github-actions", // Google official
  "hashicorp",         // HashiCorp
  "peter-evans",       // Well-known maintainer
  "peaceiris",         // Well-known maintainer
  "softprops",         // Well-known maintainer
]);

// ─── Check functions ────────────────────────────────────────────────────────

/** What a `uses` string says about itself, independent of the step using it. */
type UsesAnalysis =
  | { kind: "local" }
  | { kind: "docker"; uses: string; severity: "critical" | "high" }
  | { kind: "unrecognised"; uses: string }
  | { kind: "action"; uses: string; owner: string; repo: string; ref: string; isSha: boolean; refClass: "branch" | "version" | "other" };

function analyseUses(uses: string): UsesAnalysis {
  // Local paths run code from the same commit, so there is nothing to pin.
  if (uses.startsWith("./") || uses.startsWith("../")) return { kind: "local" };
  if (uses.startsWith("docker://")) {
    const image = uses.slice("docker://".length);
    if (/@sha256:[a-f0-9]{64}$/i.test(image)) return { kind: "local" };
    // The tag follows the last ':' of the last path part; before it may be a port.
    const name = image.slice(image.lastIndexOf("/") + 1);
    const tag = name.includes(":") ? name.slice(name.indexOf(":") + 1) : "";
    return { kind: "docker", uses: clip(uses), severity: tag === "" || tag === "latest" ? "critical" : "high" };
  }

  const match = uses.match(/^([^/]+)\/([^@]+)@(.+)$/);
  if (!match) return { kind: "unrecognised", uses: clip(uses) };

  const [, owner, repo, ref] = match as unknown as [string, string, string, string];
  return {
    kind: "action",
    uses: clip(uses),
    owner: clip(owner),
    repo: clip(repo),
    ref: clip(ref),
    isSha: /^[a-f0-9]{40}$/.test(ref),
    refClass: ref === "main" || ref === "master" ? "branch" : /^v\d+(\.\d+)*$/.test(ref) ? "version" : "other",
  };
}

function checkActionRef(
  uses: unknown,
  location: string,
  stepName: string,
  findings: Findings,
  memo: Map<string, UsesAnalysis>,
  /** Set for a job-level `uses`, which calls a reusable workflow. */
  reusable?: { inheritsSecrets: boolean },
): void {
  const noun = reusable ? "Reusable workflow in job" : "Action";
  if (typeof uses !== "string") {
    findings.push({
      severity: "medium",
      category: "action_pinning",
      location,
      description: `${reusable ? "Job" : "Step"} "${stepName}" has a 'uses' value that is not a string.`,
      recommendation: "Use owner/repo@sha format for third-party actions.",
    });
    return;
  }
  let a = memo.get(uses);
  if (!a) {
    a = analyseUses(uses);
    memo.set(uses, a);
  }
  if (a.kind === "local") return;

  if (a.kind === "docker") {
    findings.push({
      severity: a.severity,
      category: "action_pinning",
      location,
      description: `${noun} "${stepName}" runs a container image that is not pinned to a digest (${a.uses}). The tag can be moved to a different image.`,
      recommendation: "Pin the image by digest: docker://image@sha256:<digest>",
    });
    return;
  }

  if (a.kind === "unrecognised") {
    findings.push({
      severity: "medium",
      category: "action_pinning",
      location,
      description: `Unrecognized action reference format: ${a.uses}`,
      recommendation: "Use owner/repo@sha format for third-party actions.",
    });
    return;
  }

  const { owner, repo, ref, isSha, refClass } = a;

  // Check SHA pinning
  if (!isSha) {
    const inherits = reusable?.inheritsSecrets === true;
    findings.push({
      severity: refClass === "version" && !inherits ? "high" : "critical",
      category: "action_pinning",
      location,
      description: `${noun} "${stepName}" uses mutable ref "${ref}" (${a.uses}). ${refClass === "branch" ? "Branch references can be force-pushed by the action maintainer." : "Version tags can be moved to point to different commits."}${inherits ? " 'secrets: inherit' hands it every secret of the caller." : ""}`,
      recommendation: `Pin to a full commit SHA: ${owner}/${repo}@<commit-sha> # ${ref}`,
    });
  }

  // Check trusted publisher
  if (!TRUSTED_PUBLISHERS.has(owner)) {
    findings.push({
      severity: isSha ? "info" : "medium",
      category: "trusted_publishers",
      location,
      description: `${reusable ? "Reusable workflow" : "Action"} from third-party publisher "${owner}" (${a.uses}).`,
      recommendation: `Verify ${owner} is a trusted publisher. Consider forking critical actions into your org.`,
    });
  }
}

function checkPermissions(
  permissions: unknown,
  location: string,
  findings: Findings,
): void {
  if (permissions === undefined) {
    if (location === "workflow") {
      findings.push({
        severity: "medium",
        category: "permissions_scope",
        location,
        description: "No explicit permissions declared. Workflow inherits default repository permissions, which may be overly broad.",
        recommendation: "Add explicit 'permissions' block with minimum required scopes.",
      });
    }
    return;
  }

  if (permissions === "write-all" || permissions === "read-all") {
    findings.push({
      severity: permissions === "write-all" ? "critical" : "medium",
      category: "permissions_scope",
      location,
      description: `Blanket "${permissions}" permission grants access to all scopes.`,
      recommendation: "Declare individual permissions (contents: read, issues: write, etc.) with minimum required access.",
    });
    return;
  }

  if (typeof permissions === "object" && permissions !== null) {
    const perms = permissions as Record<string, string>;
    const writeScopes = Object.entries(perms).filter(([, v]) => v === "write");
    if (writeScopes.length > 3) {
      findings.push({
        severity: "high",
        category: "permissions_scope",
        location,
        description: `${writeScopes.length} scopes have write access: ${clip(writeScopes.map(([k]) => clip(k)).join(", "))}.`,
        recommendation: "Review whether all write scopes are necessary. Reduce to minimum required.",
      });
    }
  }
}

const SELF_HOSTED = "self-hosted";

/**
 * GitHub matches runner labels without regard to case. The length test comes
 * first: an alias can put one very long label on every job.
 */
const isSelfHosted = (label: unknown): boolean =>
  typeof label === "string" && label.length === SELF_HOSTED.length && asciiLower(label) === SELF_HOSTED;

function checkRunner(
  runsOn: unknown,
  jobName: string,
  findings: Findings,
  /** Per list: an alias can put one very long list on every job. */
  memo: WeakMap<unknown[], boolean>,
): void {
  // A label, a list of labels, or `{ group, labels }` with either of those.
  const labels =
    runsOn && typeof runsOn === "object" && !Array.isArray(runsOn) ? (runsOn as { labels?: unknown }).labels : runsOn;
  let selfHosted: boolean;
  if (Array.isArray(labels)) {
    selfHosted = memo.get(labels) ?? labels.some(isSelfHosted);
    memo.set(labels, selfHosted);
  } else {
    selfHosted = isSelfHosted(labels);
  }
  if (selfHosted) {
    findings.push({
      severity: "medium",
      category: "runner_security",
      location: `jobs.${jobName}`,
      description: "Self-hosted runner — ensure it is ephemeral and hardened. Persistent self-hosted runners retain state between workflow runs.",
      recommendation: "Use ephemeral self-hosted runners or GitHub-hosted runners when possible.",
    });
  }
}

interface RunAnalysis {
  refCount: number;
  /** One entry per echoed occurrence, clipped; only the first MAX_FINDINGS can ever be returned. */
  echoedRefs: string[];
  /** All echoed occurrences. */
  echoedCount: number;
  exfil: boolean;
}

/**
 * What matters inside `${{ }}`: a string literal (skipped, since it may hold `}}`
 * or the word "secrets"), the closing braces, or the `secrets` context. Contexts
 * and secret names are case-insensitive. Group 1 is a `.name` or `.*`; group 2 is
 * set for an index, `['name']`, `["name"]` or a computed one.
 */
const EXPR_TOKEN_RE =
  /'[^']*'|\}\}|(?<![\w.-])secrets(?![\w-])(?:\s*\.\s*(\*|[a-z_][\w-]*)|\s*(\[)(?:\s*(?:'[^']*'|"[^"]*")\s*\])?)?/gi;

interface SecretExpression {
  start: number;
  end: number;
  /** `toJSON(secrets)`, `secrets.*`: every secret at once. */
  wholeContext: boolean;
  /** The expression can yield a secret, not only a true or false about one. */
  yieldsSecret: boolean;
}

/** After a reference: it is compared, or it is the condition of `&&`. */
const COMPARED_AFTER_RE = /\s*(?:==|!=|<|>|&&)/y;

/**
 * Whether the reference at `[start, end)` is used only for its truth or in a
 * comparison. Left of `||` is not such a use: a set secret is the result.
 */
function onlyTested(text: string, start: number, end: number): boolean {
  COMPARED_AFTER_RE.lastIndex = end;
  if (COMPARED_AFTER_RE.test(text)) return true;
  let i = start - 1;
  while (/\s/.test(text[i]!)) i--;
  return "!=<>".includes(text[i]!);
}

/** The `${{ }}` expressions in `text` that read the secrets context, in one linear pass. */
function secretExpressions(text: string): SecretExpression[] {
  const found: SecretExpression[] = [];
  let from = 0;
  for (;;) {
    const start = text.indexOf("${{", from);
    if (start < 0) return found;
    EXPR_TOKEN_RE.lastIndex = start + 3;
    let referenced = false;
    let wholeContext = false;
    let yieldsSecret = false;
    let end = -1;
    for (let m = EXPR_TOKEN_RE.exec(text); m; m = EXPR_TOKEN_RE.exec(text)) {
      if (m[0] === "}}") {
        end = EXPR_TOKEN_RE.lastIndex;
        break;
      }
      if (m[0].startsWith("'")) continue;
      referenced = true;
      wholeContext ||= m[1] === "*" || (!m[1] && !m[2]);
      yieldsSecret ||= !onlyTested(text, m.index, EXPR_TOKEN_RE.lastIndex);
    }
    // Never closed: GitHub rejects the workflow.
    if (end < 0) return found;
    if (referenced) found.push({ start, end, wholeContext, yieldsSecret });
    from = end;
  }
}

/** What a string reads of the secrets context. */
type SecretUse = "none" | "some" | "all";

/** Memoised: an aliased string reaches many env and `with` maps and is scanned once. */
function secretUse(text: string, memo: Map<string, SecretUse>): SecretUse {
  let use = memo.get(text);
  if (!use) {
    const found = secretExpressions(text);
    use = found.some((e) => e.wholeContext) ? "all" : found.length > 0 ? "some" : "none";
    memo.set(text, use);
  }
  return use;
}

/** Whether any string in `value` (a string, list or map) passes the whole secrets context. */
function passesAllSecrets(value: unknown, memo: Map<string, SecretUse>, seen: WeakSet<object>): boolean {
  if (typeof value === "string") return secretUse(value, memo) === "all";
  if (!value || typeof value !== "object" || seen.has(value)) return false;
  seen.add(value);
  return Object.values(value).some((v) => passesAllSecrets(v, memo, seen));
}

function wholeContextFinding(location: string, subject: string): Finding {
  return {
    severity: "high",
    category: "secret_exposure",
    location,
    description: `${subject} passes the whole secrets context (toJSON(secrets) or secrets.*), exposing every secret at once.`,
    recommendation: "Pass only the individual secrets that are needed.",
  };
}
const asciiLower = (s: string) => s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
const isLineTerminator = (c: string) => c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029";

/**
 * Which secret references a `run` string echoes, in one linear pass.
 *
 * Same rule as the regex it replaces, `new RegExp("echo.*" + ref, "i")`: a ref
 * is echoed when, case-insensitively, `echo` appears before it with no line
 * terminator in between (`.` does not cross one; the ref itself may, since its
 * `\s*` does). Lower-casing is ASCII-only, so offsets do not move, and a
 * non-ASCII character could never have matched these ASCII patterns anyway.
 */
function analyseRun(run: string): RunAnalysis {
  // Echoing or sending `secrets.X != ''` gives away no secret.
  const expressions = secretExpressions(run).filter((e) => e.yieldsSecret);
  const refs = expressions.map((e) => run.slice(e.start, e.end));
  const echoed = new Set<string>();
  if (refs.length > 0) {
    const lower = asciiLower(run);
    // For each offset q: start of the last `echo` ending at or before q, and the
    // last line terminator before q. Echoed iff the echo is the later of the two.
    const lastEcho = new Int32Array(lower.length + 1).fill(-1);
    const lastTerm = new Int32Array(lower.length + 1).fill(-1);
    for (let q = 1; q <= lower.length; q++) {
      lastTerm[q] = isLineTerminator(lower[q - 1]!) ? q - 1 : lastTerm[q - 1]!;
      lastEcho[q] = q >= 4 && lower.startsWith("echo", q - 4) ? q - 4 : lastEcho[q - 1]!;
    }
    for (const { start: q, end } of expressions) {
      if (lastEcho[q]! >= 0 && lastEcho[q]! > lastTerm[q]!) echoed.add(lower.slice(q, end));
    }
  }
  const exfil =
    refs.length > 0 && (run.includes("curl") || run.includes("wget")) && /https?:\/\/(?!(?:api\.)?github\.com(?::\d+)?(?:[\/?#"'`\s)\]}|;&<>,\\]|$))/.test(run);
  const echoedRefs: string[] = [];
  let echoedCount = 0;
  for (const ref of refs) {
    if (!echoed.has(asciiLower(ref))) continue;
    echoedCount++;
    if (echoedRefs.length < MAX_FINDINGS) echoedRefs.push(clip(ref));
  }
  return { refCount: refs.length, echoedRefs, echoedCount, exfil };
}

function checkSecretUsage(
  run: string,
  location: string,
  stepName: string,
  findings: Findings,
  memo: Map<string, RunAnalysis>,
): void {
  // Memoised: an aliased `run` string (or one repeated across steps) is analysed once.
  let a = memo.get(run);
  if (!a) {
    a = analyseRun(run);
    memo.set(run, a);
  }
  if (a.refCount === 0) return;

  // Check if secrets are echoed/logged (one finding per occurrence, as before).
  // Occurrences there is no room to return are counted without being built.
  const room = Math.max(0, MAX_FINDINGS - findings.counts.critical);
  const shown = Math.min(room, a.echoedRefs.length);
  const finding = (ref: string) => ({
    category: "secret_exposure",
    location,
    description: `Step "${stepName}" appears to echo secret ${ref} to output.`,
    recommendation: "Never echo secrets. Use them directly in environment variables or command arguments.",
  });
  for (let i = 0; i < shown; i++) findings.add("critical", () => finding(a.echoedRefs[i]!));
  if (a.echoedCount > shown) findings.add("critical", () => finding(a.echoedRefs[shown]!), a.echoedCount - shown);

  // Check if run step uses secrets with curl/wget (data exfiltration risk)
  if (a.exfil) {
    findings.push({
      severity: "high",
      category: "secret_exposure",
      location,
      description: `Step "${stepName}" uses secrets with external HTTP request. Potential exfiltration vector.`,
      recommendation: "Verify the external URL is trusted. Consider using OIDC tokens instead of long-lived secrets.",
    });
  }
}

function checkEnvSecrets(
  env: Record<string, unknown>,
  location: string,
  stepName: string,
  findings: Findings,
  memo: Map<string, SecretUse>,
): void {
  for (const [key, value] of Object.entries(env)) {
    if (
      typeof value === "string" &&
      (value.includes("secrets.") || secretUse(value, memo) !== "none") &&
      key.toUpperCase() !== key
    ) {
      findings.push({
        severity: "low",
        category: "secret_exposure",
        location,
        description: `Step "${stepName}" maps secret to non-uppercase env var "${clip(key)}". Convention: secret env vars should be UPPER_CASE.`,
        recommendation: `Rename to ${clip(key).toUpperCase()}.`,
      });
    }
  }
}

function checkTriggers(on: unknown, findings: Findings): void {
  // `on:` may be a map, a single event name, or a list of names.
  let triggers: Record<string, unknown>;
  if (typeof on === "string") {
    triggers = { [on]: null };
  } else if (Array.isArray(on)) {
    triggers = {};
    for (const name of ["pull_request_target", "workflow_dispatch"]) {
      if (on.includes(name)) triggers[name] = null;
    }
  } else if (on && typeof on === "object") {
    triggers = on as Record<string, unknown>;
  } else {
    return;
  }

  // pull_request_target is dangerous — runs in the context of the base branch
  if ("pull_request_target" in triggers) {
    findings.push({
      severity: "critical",
      category: "dangerous_triggers",
      location: "on.pull_request_target",
      description: "pull_request_target runs with write permissions and secrets access in the context of the base branch. Attackers can submit PRs that execute arbitrary code with repository write access.",
      recommendation: "Avoid pull_request_target unless absolutely necessary. If used, never checkout the PR head ref or run untrusted code.",
    });
  }

  // workflow_dispatch with no input validation
  if ("workflow_dispatch" in triggers) {
    const dispatch = triggers.workflow_dispatch as Record<string, unknown> | null;
    if (!dispatch?.inputs) {
      findings.push({
        severity: "info",
        category: "dangerous_triggers",
        location: "on.workflow_dispatch",
        description: "workflow_dispatch with no defined inputs. Any user with write access can trigger this workflow.",
        recommendation: "Define explicit inputs with descriptions and constraints if the workflow performs sensitive operations.",
      });
    }
  }
}
