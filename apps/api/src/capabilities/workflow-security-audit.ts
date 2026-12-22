import { registerCapability, type CapabilityInput } from "./index.js";
import jsYaml from "js-yaml";
import { ResourceLimitError } from "../lib/resource-limits.js";

/**
 * Audits GitHub Actions workflow YAML for supply chain security risks.
 * Pure computation — no external API calls. Catches:
 * - Unpinned actions (mutable tags instead of commit SHAs)
 * - Overly broad permissions
 * - Secret exposure in untrusted contexts
 * - Third-party actions from unverified publishers
 * - Dangerous patterns (pull_request_target, workflow_dispatch with code checkout)
 *
 * Bounded work on hostile input (PR #1259 review, 2026-12-22):
 * js-yaml resolves an alias to the same object rather than a copy, so
 * `s: &S [N steps]` with M jobs set to `steps: *S` hands the audit N x M steps
 * from N + M lines (1000 x 1000, 37 KB, cost 6.1 s and 1.35 GB). So:
 *   - input over MAX_WORKFLOW_BYTES is refused before parsing;
 *   - an aliased job, step list, env map or permissions map is audited once
 *     (`seen`), under the first location that reaches it;
 *   - at most MAX_STEPS_AUDITED steps are walked and MAX_FINDINGS findings
 *     returned, and `truncated` says when either cap was hit;
 *   - the echoed-secret check is a linear pass, memoised per `run` string (the
 *     old per-reference `echo.*REF` regex backtracked: 94 KB took 60 s).
 * Tests: workflow-security-audit.alias-bomb.test.ts.
 */

/** 64 KB. Real workflows are a few KB; GitHub's own limit on a file is far above any we need. */
export const MAX_WORKFLOW_BYTES = 64 * 1024;
/** Steps walked across all jobs, aliases counted once. */
export const MAX_STEPS_AUDITED = 2000;
/** Findings returned. Summary counts and risk level are over the returned findings. */
export const MAX_FINDINGS = 500;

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
  const workflow = typeof raw === "string" ? raw.trim() : "";
  if (!workflow || workflow.length < 20) {
    throw new Error("'workflow' is required. Provide GitHub Actions workflow YAML content.");
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = jsYaml.load(workflow) as Record<string, unknown>;
  } catch (e: any) {
    throw new Error(`Invalid YAML: ${e.message}`);
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Workflow YAML must be a valid object with 'jobs' key.");
  }

  const findings = new Findings(MAX_FINDINGS);
  const seen = new WeakSet<object>();
  /** True the first time an object is reached; aliases reach the same object again. */
  const firstVisit = (v: unknown): boolean => {
    if (!v || typeof v !== "object") return true;
    if (seen.has(v)) return false;
    seen.add(v);
    return true;
  };
  const runMemo = new Map<string, RunAnalysis>();
  let stepsAudited = 0;
  let stepCapHit = false;

  // Check top-level permissions
  if (firstVisit(parsed.permissions)) checkPermissions(parsed.permissions, "workflow", findings);

  // Check each job
  const jobs = (parsed.jobs ?? {}) as Record<string, Record<string, unknown>>;
  walk: for (const [jobName, job] of Object.entries(jobs)) {
    if (findings.full) break;
    if (!job || typeof job !== "object") continue;
    if (!firstVisit(job)) continue;

    // Job-level permissions
    if (firstVisit(job.permissions)) checkPermissions(job.permissions, `jobs.${jobName}`, findings);

    // Runner
    checkRunner(job["runs-on"], jobName, findings);

    // Steps
    const steps = (job.steps ?? []) as Array<Record<string, unknown>>;
    if (!firstVisit(steps) || !Array.isArray(steps)) continue;
    for (let i = 0; i < steps.length; i++) {
      if (findings.full) break walk;
      if (stepsAudited >= MAX_STEPS_AUDITED) {
        stepCapHit = true;
        break walk;
      }
      stepsAudited++;
      const step = steps[i];
      if (!step) continue;
      const stepId = (step.name as string) ?? (step.id as string) ?? `step ${i + 1}`;
      const location = `jobs.${jobName}.steps[${i}]`;

      // Check action references
      if (step.uses) {
        checkActionRef(step.uses as string, location, stepId, findings);
      }

      // Check for secret usage in run steps
      if (step.run && typeof step.run === "string") {
        checkSecretUsage(step.run, location, stepId, findings, runMemo);
      }

      // Check environment variable secret exposure
      if (step.env && typeof step.env === "object" && firstVisit(step.env)) {
        checkEnvSecrets(step.env as Record<string, unknown>, location, stepId, findings);
      }
    }
  }

  // Check triggers for dangerous patterns
  checkTriggers(parsed.on ?? parsed.true, findings);

  const list = findings.list;
  const truncated = stepCapHit || findings.dropped;

  // Compute risk level
  const critical = list.filter((f) => f.severity === "critical").length;
  const high = list.filter((f) => f.severity === "high").length;
  const medium = list.filter((f) => f.severity === "medium").length;
  const riskLevel = critical > 0 ? "critical" : high > 0 ? "high" : medium > 0 ? "medium" : "low";

  return {
    output: {
      risk_level: riskLevel,
      findings_count: list.length,
      findings: list,
      summary: {
        critical,
        high,
        medium,
        low: list.filter((f) => f.severity === "low").length,
        info: list.filter((f) => f.severity === "info").length,
      },
      checks_performed: [
        "action_pinning",
        "permissions_scope",
        "secret_exposure",
        "trusted_publishers",
        "dangerous_triggers",
        "runner_security",
      ],
      truncated,
      ...(truncated
        ? {
            truncation_reason: stepCapHit
              ? `Stopped after ${MAX_STEPS_AUDITED} steps; later steps were not audited.`
              : `Stopped at ${MAX_FINDINGS} findings; later findings were not returned.`,
          }
        : {}),
      steps_audited: stepsAudited,
    },
    provenance: { source: "static-analysis", fetched_at: new Date().toISOString() },
  };
});

// ─── Types ──────────────────────────────────────────────────────────────────

interface Finding {
  severity: "critical" | "high" | "medium" | "low" | "info";
  category: string;
  location: string;
  description: string;
  recommendation: string;
}

/** A findings list that stops accepting at its cap and remembers that it did. */
class Findings {
  readonly list: Finding[] = [];
  dropped = false;
  constructor(private readonly cap: number) {}
  get full(): boolean {
    return this.list.length >= this.cap;
  }
  push(f: Finding): void {
    if (this.full) {
      this.dropped = true;
      return;
    }
    this.list.push(f);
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

function checkActionRef(uses: string, location: string, stepName: string, findings: Findings): void {
  // Skip Docker and local path references
  if (uses.startsWith("docker://") || uses.startsWith("./") || uses.startsWith("../")) return;

  const match = uses.match(/^([^/]+)\/([^@]+)@(.+)$/);
  if (!match) {
    findings.push({
      severity: "medium",
      category: "action_pinning",
      location,
      description: `Unrecognized action reference format: ${uses}`,
      recommendation: "Use owner/repo@sha format for third-party actions.",
    });
    return;
  }

  const [, owner, , ref] = match;

  // Check SHA pinning
  const isSha = /^[a-f0-9]{40}$/.test(ref);
  const isMutableTag = !isSha;

  if (isMutableTag) {
    const isVersionTag = /^v\d+(\.\d+)*$/.test(ref);
    const severity = ref === "main" || ref === "master" ? "critical" : isVersionTag ? "high" : "critical";

    findings.push({
      severity,
      category: "action_pinning",
      location,
      description: `Action "${stepName}" uses mutable ref "${ref}" (${uses}). ${ref === "main" || ref === "master" ? "Branch references can be force-pushed by the action maintainer." : "Version tags can be moved to point to different commits."}`,
      recommendation: `Pin to a full commit SHA: ${owner}/${match[2]}@<commit-sha> # ${ref}`,
    });
  }

  // Check trusted publisher
  if (!TRUSTED_PUBLISHERS.has(owner!)) {
    findings.push({
      severity: isSha ? "info" : "medium",
      category: "trusted_publishers",
      location,
      description: `Action from third-party publisher "${owner}" (${uses}).`,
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
        description: `${writeScopes.length} scopes have write access: ${writeScopes.map(([k]) => k).join(", ")}.`,
        recommendation: "Review whether all write scopes are necessary. Reduce to minimum required.",
      });
    }
  }
}

function checkRunner(
  runsOn: unknown,
  jobName: string,
  findings: Findings,
): void {
  if (!runsOn) return;
  const runner = typeof runsOn === "string" ? runsOn : Array.isArray(runsOn) ? runsOn[0] : null;
  if (typeof runner !== "string") return;

  if (runner === "self-hosted") {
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
  refs: string[];
  echoed: Set<string>;
  exfil: boolean;
}

const SECRET_REF_RE = /\$\{\{\s*secrets\.[A-Z_]+\s*\}\}/g;
/** The same shape, case-insensitive the way the old `new RegExp(..., "i")` was. */
const SECRET_REF_ANY_CASE_RE = /\$\{\{\s*secrets\.[a-z_]+\s*\}\}/g;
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
  const refs = run.match(SECRET_REF_RE) ?? [];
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
    for (const m of lower.matchAll(SECRET_REF_ANY_CASE_RE)) {
      const q = m.index!;
      if (lastEcho[q]! >= 0 && lastEcho[q]! > lastTerm[q]!) echoed.add(m[0]);
    }
  }
  const exfil =
    refs.length > 0 && (run.includes("curl") || run.includes("wget")) && /https?:\/\/(?!github\.com|api\.github\.com)/.test(run);
  return { refs, echoed, exfil };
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
  if (a.refs.length === 0) return;

  // Check if secrets are echoed/logged (one finding per occurrence, as before)
  for (const ref of a.refs) {
    if (findings.full) return;
    if (a.echoed.has(asciiLower(ref))) {
      findings.push({
        severity: "critical",
        category: "secret_exposure",
        location,
        description: `Step "${stepName}" appears to echo secret ${ref} to output.`,
        recommendation: "Never echo secrets. Use them directly in environment variables or command arguments.",
      });
    }
  }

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
): void {
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string" && value.includes("secrets.") && key.toUpperCase() !== key) {
      findings.push({
        severity: "low",
        category: "secret_exposure",
        location,
        description: `Step "${stepName}" maps secret to non-uppercase env var "${key}". Convention: secret env vars should be UPPER_CASE.`,
        recommendation: `Rename to ${key.toUpperCase()}.`,
      });
    }
  }
}

function checkTriggers(on: unknown, findings: Findings): void {
  if (!on || typeof on !== "object") return;

  const triggers = on as Record<string, unknown>;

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
