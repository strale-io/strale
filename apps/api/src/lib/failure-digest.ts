/**
 * Daily failure digest to the agent bus (DEC-20261220-B, layer 1).
 *
 * No session has production database access, so the only way to see WHY paid
 * calls fail is for the service to say so itself. Once a day it posts one
 * comment: for the 15 tools with the most failed paid attempts over seven days,
 * how many attempts and failures, the split by failure class, and inside each
 * class the top five NORMALISED error signatures.
 *
 * This repository is public and DEC-20260815-A allows only anonymous product
 * insight from transaction evidence, so the digest is a privacy boundary.
 * Error text routinely quotes what the caller sent (a URL, a company name, an
 * address). {@link normalizeErrorSignature} therefore keeps only OUR OWN fixed
 * wording plus HTTP status codes, and drops everything that could be an input.
 * It errs toward losing detail: a signature that reads too vague is a defect
 * in the digest, a signature that echoes a host is a defect in the privacy
 * boundary. Only slugs, classes, counts and normalised signatures leave the
 * collector; raw error text never does.
 *
 * Scheduling: the job coordinator's `job_schedule` row is the ledger. A new
 * job's first run is `startupDelayMs` after its row is first created, so the
 * first digest follows the first boot after deploy, then one every 24 hours.
 * That needs no migration block.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { externalCustomers } from "./metrics/populations.js";
import { deliverToBus } from "./alert-bus.js";
import { registerJobSync } from "./job-coordinator.js";
import { log } from "./log.js";
import { classifyTransactionFailure, type TransactionFailureClass } from "./transaction-failure-taxonomy.js";

const DAY = 86_400_000;
export const DIGEST_TOOLS = 15;
export const DIGEST_SIGNATURES = 5;
export const SIGNATURE_MAX = 120;

/** Upper-case words that are our own vocabulary, not an identifier. */
const KEEP_CAPS = new Set([
  "HTTP", "HTTPS", "DNS", "SSL", "TLS", "URL", "URI", "API", "IP", "JSON", "PDF", "HTML", "CSV", "XML", "TXT",
  "ABN", "VAT", "IBAN", "JWT", "BIC", "EIN", "UUID", "RDAP", "WHOIS", "ISO", "SSRF", "CORS", "OCR", "LLM", "TLD", "CNAME", "MX", "NS", "SPF", "DMARC", "DKIM",
]);

/**
 * Reduce one raw error string to a signature safe to publish.
 *
 * Order matters: status codes are lifted out first (they are the one number we
 * want), then everything that can carry an input is removed, then the text is
 * cut at the first colon, because our messages put the reason before it and the
 * echoed subject after it.
 */
export function normalizeErrorSignature(raw: string | null | undefined): string {
  let s = String(raw ?? "").split(/\r?\n/)[0] ?? "";
  if (!s.trim()) return "(no message)";

  const codes: string[] = [];
  for (const m of s.matchAll(/\b(?:HTTP|status(?: code)?)\s*[:=]?\s*([1-5]\d\d)\b/gi)) {
    if (!codes.includes(m[1]!)) codes.push(m[1]!);
  }

  s = s
    // quoted strings and JSON fragments: whatever sits between the marks is input
    .replace(/"[^"]*"|“[^”]*”|'[^']*'|‘[^’]*’|`[^`]*`/g, " ")
    .replace(/\{[^}]*\}?|\[[^\]]*\]?/g, " ")
    // URLs, emails, IPv4/IPv6, hostnames and path-like tokens
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, " ")
    .replace(/\bwww\.\S*/gi, " ")
    .replace(/\S+@\S+/g, " ")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, " ")
    .replace(/\b[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\b/gi, " ")
    .replace(/(?:[a-z0-9_-]+\.)+[a-z]{2,}\b/gi, " ")
    .replace(/(?:^|\s)[~.]?\/\S+/g, " ")
    // the subject of a lookup verb, quoted or not, is the caller's
    .replace(/\b(?:fetch(?:ing)?|resolve|resolving|find|finding|lookup|look up|reach|access|connect to|geocode|parse|read)\s+(?!the\b|a\b|an\b|any\b|this\b|that\b|robots\b)\S+/gi, (m) => m.split(/\s+/)[0]! + " ")
    // cut where an echoed subject starts
    .replace(/\s(?:matching|named|called|for|from|at|about|containing|with value|against)\b.*$/i, "");

  // keep our wording up to the first colon
  s = s.split(":")[0]!;
  // words that can be identifiers: digits mixed in, or an unexpected capitalised token
  s = s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const bare = w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
      if (!bare) return "";
      if (/\d/.test(bare)) return /^\d{1,2}$/.test(bare) ? bare : "#";
      if (/^[A-Z]{3,}$/.test(bare) && !KEEP_CAPS.has(bare)) return "#";
      if (/[a-z]/.test(bare) && /[A-Z]/.test(bare.slice(1))) return "#";
      if (bare.length > 24) return "#";
      return w.replace(/[^A-Za-z0-9'’().,;!?-]/g, "");
    })
    .filter(Boolean)
    .join(" ")
    .replace(/(?:#\s*){2,}/g, "# ")
    .replace(/\s+([.,;!?])/g, "$1")
    .trim();

  // the status code(s) are appended from the lifted list, never read back from the text
  const tail = codes.length ? ` [HTTP ${codes.slice(0, 2).join("/")}]` : "";
  let out = s.replace(/\s*\(\s*\)/g, "").replace(/\s{2,}/g, " ").trim();
  if (!out) out = "(unrecognised text)";
  const room = SIGNATURE_MAX - tail.length;
  if (out.length > room) out = out.slice(0, Math.max(0, room - 1)).trimEnd() + "…";
  return out + tail;
}

export interface DigestRow {
  slug: string;
  status: string;
  error: string | null;
  n: number;
}

export interface DigestTool {
  slug: string;
  attempts: number;
  failed: number;
  classes: {
    cls: TransactionFailureClass;
    failed: number;
    signatures: { signature: string; n: number }[];
  }[];
}

export interface FailureDigest {
  from: string;
  to: string;
  attempts: number;
  failed: number;
  tools: DigestTool[];
}

/** Pure: grouped rows in, digest out. */
export function buildFailureDigest(rows: DigestRow[], window: { from: string; to: string }): FailureDigest {
  type Acc = { attempts: number; failed: number; classes: Map<TransactionFailureClass, { failed: number; sigs: Map<string, number> }> };
  const tools = new Map<string, Acc>();
  let attempts = 0;
  let failed = 0;
  for (const r of rows) {
    const n = Number(r.n);
    const t = tools.get(r.slug) ?? { attempts: 0, failed: 0, classes: new Map() };
    tools.set(r.slug, t);
    t.attempts += n;
    attempts += n;
    if (r.status !== "failed") continue;
    t.failed += n;
    failed += n;
    const cls = classifyTransactionFailure(r.error);
    const c = t.classes.get(cls) ?? { failed: 0, sigs: new Map() };
    t.classes.set(cls, c);
    c.failed += n;
    const sig = normalizeErrorSignature(r.error);
    c.sigs.set(sig, (c.sigs.get(sig) ?? 0) + n);
  }
  const byCount = <T>(a: [T, number], b: [T, number]) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]));
  const ranked = [...tools.entries()]
    .filter(([, t]) => t.failed > 0)
    .sort((a, b) => b[1].failed - a[1].failed || a[0].localeCompare(b[0]))
    .slice(0, DIGEST_TOOLS)
    .map(([slug, t]): DigestTool => ({
      slug,
      attempts: t.attempts,
      failed: t.failed,
      classes: [...t.classes.entries()]
        .sort((a, b) => b[1].failed - a[1].failed || a[0].localeCompare(b[0]))
        .map(([cls, c]) => ({
          cls,
          failed: c.failed,
          signatures: [...c.sigs.entries()].sort(byCount).slice(0, DIGEST_SIGNATURES).map(([signature, n]) => ({ signature, n })),
        })),
    }));
  return { ...window, attempts, failed, tools: ranked };
}

const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1)}%` : "n/a");

/** Plain markdown, the bus comment body. Stockholm time is for the reader; the window is UTC days. */
export function renderFailureDigest(d: FailureDigest): string {
  const lines = [
    `Failed paid attempts, 7 days (${d.from.slice(0, 10)} to ${d.to.slice(0, 10)}, UTC), external callers only: ${d.failed} failed of ${d.attempts} (${pct(d.failed, d.attempts)}).`,
    "Failed attempts are not charged. Signatures are normalised: inputs, hosts and numbers are removed.",
  ];
  for (const t of d.tools) {
    lines.push("", `${t.slug}: ${t.failed} failed of ${t.attempts} (${pct(t.failed, t.attempts)})`);
    for (const c of t.classes) {
      lines.push(`- ${c.cls}: ${c.failed}`);
      for (const s of c.signatures) lines.push(`  - ${s.n} x ${s.signature}`);
    }
  }
  if (d.tools.length === 0) lines.push("", "No failed paid attempts in the window.");
  return lines.join("\n");
}

export async function collectFailureDigest(now = new Date()): Promise<FailureDigest> {
  const to = new Date(Math.floor(now.getTime() / DAY) * DAY);
  const from = new Date(to.getTime() - 7 * DAY);
  const rows = await getDb().execute(sql`
    SELECT COALESCE(c.slug, t.solution_slug, 'unknown') AS slug, t.status,
      CASE WHEN t.status = 'failed' THEN t.error END AS error, COUNT(*)::int AS n
    FROM transactions t LEFT JOIN capabilities c ON c.id = t.capability_id
    WHERE t.status IN ('completed', 'failed') AND t.price_cents > 0
      AND t.created_at >= ${from.toISOString()} AND t.created_at < ${to.toISOString()}
      AND ${externalCustomers("t")}
    GROUP BY 1, 2, 3`);
  return buildFailureDigest(rows as unknown as DigestRow[], { from: from.toISOString(), to: new Date(to.getTime() - 1).toISOString() });
}

export async function sendFailureDigest(): Promise<{ outcome: "delivered" | "not_delivered"; failed: number }> {
  const digest = await collectFailureDigest();
  const delivered = await deliverToBus({
    subject: `Failure digest: ${digest.failed} failed paid attempts in 7 days`,
    body: renderFailureDigest(digest),
    severity: "info",
  });
  log.info({ label: "failure-digest.run", delivered, failed: digest.failed, tools: digest.tools.length }, "failure-digest.run");
  return { outcome: delivered ? "delivered" : "not_delivered", failed: digest.failed };
}

export function startFailureDigest(): void {
  registerJobSync({ name: "failure-digest", intervalMs: DAY, startupDelayMs: 5 * 60_000, handler: () => sendFailureDigest() });
}
