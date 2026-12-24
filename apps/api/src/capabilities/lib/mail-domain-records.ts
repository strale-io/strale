/**
 * BIMI, MTA-STS and TLS-RPT for email-auth-check.
 *
 *   BIMI     default._bimi.<domain>, draft-brand-indicators-for-message-identification-15
 *   MTA-STS  _mta-sts.<domain> plus https://mta-sts.<domain>/.well-known/mta-sts.txt, RFC 8461
 *   TLS-RPT  _smtp._tls.<domain>, RFC 8460
 *
 * Each is reported as its own fact with its own status:
 *
 *   not_published    the DNS answered, and there is no such record
 *   invalid          something is published that a mail server must not use
 *   could_not_check  no answer was obtained, so nothing is known
 *
 * could_not_check does not fail the call: SPF, DMARC and DKIM are the tool's
 * main answer and stay as they were. It is never reported as not_published.
 */
import { Resolver } from "node:dns/promises";
import { getDomain } from "tldts";
import { isCapabilityRefusal } from "../../lib/capability-refusal.js";
import { MAX_MTA_STS_POLICY_BYTES, readTextWithLimit, ResourceLimitError } from "../../lib/resource-limits.js";
import { discardBody, safeFetch } from "../../lib/safe-fetch.js";
import { SiteAccessRefusedError } from "../../lib/site-access.js";
import { fetchUnavailable, isDnsNegative, ssrfBlocked, UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { UrlValidationError } from "../../lib/url-validator.js";

/** c-ares would otherwise hold a silent name for 20 seconds and more. */
const QUERY = { timeout: 2000, tries: 2 };
const DNS_MS = 6_500;
/** The policy file, its robots.txt check included. */
export const POLICY_FILE_MS = 8_000;
/** RFC 8461 section 3.2. */
const MAX_MAX_AGE = 31_557_600;

type Lookup = { records: string[] } | { failed: string };

async function lookUpTxt(name: string): Promise<Lookup> {
  const resolver = new Resolver(QUERY);
  const timer = setTimeout(() => resolver.cancel(), DNS_MS);
  try {
    return { records: (await resolver.resolveTxt(name)).map((chunks) => chunks.join("")) };
  } catch (err) {
    // degraded-ok: a lookup without an answer is reported as could_not_check, never as a missing record.
    if (isDnsNegative(err)) return { records: [] };
    const code = (err as { code?: unknown } | null)?.code;
    // No resolver code: our own defect, not a DNS failure.
    if (typeof code !== "string") throw err;
    return { failed: `The DNS lookup of ${name} failed (${code === "ECANCELLED" ? "ETIMEOUT" : code}). Retry later.` };
  } finally {
    clearTimeout(timer);
  }
}

/** `name=value` pairs of a semicolon-separated record; the first of a repeated name wins. Null when a part has no `=`. */
function tagsOf(record: string): Map<string, string> | null {
  const tags = new Map<string, string>();
  for (const part of record.split(";")) {
    if (part.trim() === "") continue;
    const at = part.indexOf("=");
    if (at === -1) return null;
    const name = part.slice(0, at).trim();
    if (!tags.has(name)) tags.set(name, part.slice(at + 1).trim());
  }
  return tags;
}

/**
 * The one usable record among the TXT answers. `like` finds records that are
 * meant to be this kind; `exact` is what the standard accepts. A record that is
 * only `like` is ignored by mail servers, which is worth saying: "invalid".
 */
function pickRecord(records: string[], label: string, prefix: string, exact: RegExp, like: RegExp):
  | { found: string }
  | { found: null; record: string | null; reason: string | null } {
  const usable = records.filter((r) => exact.test(r));
  if (usable.length === 1) return { found: usable[0]! };
  if (usable.length > 1) {
    return { found: null, record: usable[0]!, reason: `${usable.length} ${label} records are published; mail servers ignore them all unless there is exactly one.` };
  }
  const near = records.find((r) => like.test(r));
  if (near === undefined) return { found: null, record: null, reason: null };
  return { found: null, record: near, reason: `The record does not begin with "${prefix}", so mail servers ignore it.` };
}

function isHttpsUrl(value: string): boolean {
  return URL.canParse(value) && new URL(value).protocol === "https:";
}

// ─── BIMI ───────────────────────────────────────────────────────────────────

export interface BimiFact {
  status: "present" | "declined" | "not_published" | "invalid" | "could_not_check";
  record: string | null;
  logo_url: string | null;
  certificate_url: string | null;
  inherited_from: string | null;
  reason: string | null;
}

export async function checkBimi(domain: string): Promise<BimiFact> {
  const none = { record: null, logo_url: null, certificate_url: null, inherited_from: null, reason: null };
  // Discovery step 5: with no record of its own, a subdomain uses its
  // organizational domain's. Private suffixes count: a site on a shared
  // hosting domain does not speak for the host.
  const parent = getDomain(domain, { allowPrivateDomains: true });
  for (const name of parent && parent !== domain ? [domain, parent] : [domain]) {
    const answer = await lookUpTxt(`default._bimi.${name}`);
    if ("failed" in answer) return { ...none, status: "could_not_check", reason: answer.failed };
    const picked = pickRecord(answer.records, "BIMI", "v=BIMI1;", /^v\s*=\s*BIMI1\s*(;|$)/, /^\s*v\s*=\s*BIMI1/i);
    if (picked.found === null && picked.record === null) continue;
    const at = { ...none, inherited_from: name === domain ? null : name };
    if (picked.found === null) return { ...at, status: "invalid", record: picked.record, reason: picked.reason };

    const record = picked.found;
    const tags = tagsOf(record);
    const logo = tags?.get("l");
    const certificate = tags?.get("a") || null;
    if (logo === undefined) return { ...at, status: "invalid", record, reason: "The record has no l= tag, which must name the logo." };
    if (certificate !== null && !isHttpsUrl(certificate)) return { ...at, status: "invalid", record, reason: "The a= tag is not an https address." };
    if (logo === "") {
      return {
        ...at, status: "declined", record, certificate_url: certificate,
        reason: tags!.get("lps") ? "Declined for the default selector only: lps= sends some sender addresses to other selectors, which are not checked." : null,
      };
    }
    if (!isHttpsUrl(logo)) return { ...at, status: "invalid", record, reason: "The l= tag is not an https address." };
    return { ...at, status: "present", record, logo_url: logo, certificate_url: certificate };
  }
  return { ...none, status: "not_published" };
}

// ─── TLS-RPT ────────────────────────────────────────────────────────────────

export interface TlsRptFact {
  status: "present" | "not_published" | "invalid" | "could_not_check";
  record: string | null;
  report_to: string[];
  reason: string | null;
}

export async function checkTlsRpt(domain: string): Promise<TlsRptFact> {
  const none = { record: null, report_to: [], reason: null };
  const answer = await lookUpTxt(`_smtp._tls.${domain}`);
  if ("failed" in answer) return { ...none, status: "could_not_check", reason: answer.failed };
  const picked = pickRecord(answer.records, "TLS-RPT", "v=TLSRPTv1;", /^v=TLSRPTv1;/, /^\s*v\s*=\s*TLSRPTv1/i);
  if (picked.found === null) {
    return { ...none, status: picked.record === null ? "not_published" : "invalid", record: picked.record, reason: picked.reason };
  }
  const targets = (tagsOf(picked.found)?.get("rua") ?? "").split(",").map((uri) => uri.trim()).filter((uri) => /^(mailto:|https:\/\/)\S+$/i.test(uri));
  if (targets.length === 0) {
    return { ...none, status: "invalid", record: picked.found, reason: "The record has no rua= tag with a mailto: or https: address to send reports to." };
  }
  return { status: "present", record: picked.found, report_to: targets, reason: null };
}

// ─── MTA-STS ────────────────────────────────────────────────────────────────

export interface MtaStsFact {
  status: "present" | "not_published" | "invalid" | "could_not_check";
  record: string | null;
  policy_id: string | null;
  policy_url: string | null;
  mode: "enforce" | "testing" | "none" | null;
  mx_patterns: string[];
  max_age_seconds: number | null;
  reason: string | null;
}

type Policy = Pick<MtaStsFact, "mode" | "mx_patterns" | "max_age_seconds">;
type PolicyFile = { policy: Policy } | { invalid: string } | { failed: string };

const MX_PATTERN = /^(\*\.)?(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*$/i;

/** RFC 8461 section 3.2. Names are case-sensitive; unknown ones are ignored, and so is a repeated one other than mx. */
export function parseMtaStsPolicy(text: string): { policy: Policy } | { invalid: string } {
  const fields = new Map<string, string>();
  const mx: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const at = line.indexOf(":");
    if (at === -1) return { invalid: "The policy file has a line that is not a \"name: value\" pair." };
    const name = line.slice(0, at);
    const value = line.slice(at + 1).trim();
    if (name === "mx") mx.push(value);
    else if (!fields.has(name)) fields.set(name, value);
  }
  if (fields.get("version") !== "STSv1") return { invalid: "The policy file does not say \"version: STSv1\"." };
  const mode = fields.get("mode");
  if (mode !== "enforce" && mode !== "testing" && mode !== "none") {
    return { invalid: "The policy file has no mode of enforce, testing or none." };
  }
  const maxAge = fields.get("max_age") ?? "";
  if (!/^\d{1,10}$/.test(maxAge) || Number(maxAge) > MAX_MAX_AGE) {
    return { invalid: `The policy file has no max_age between 0 and ${MAX_MAX_AGE} seconds.` };
  }
  if (mx.some((pattern) => !MX_PATTERN.test(pattern))) return { invalid: "The policy file has an mx line that is not a host name." };
  if (mx.length === 0 && mode !== "none") return { invalid: "The policy file names no mail servers (mx)." };
  return { policy: { mode, mx_patterns: mx, max_age_seconds: Number(maxAge) } };
}

/** Statuses that say nothing about the file: the server failed, or refused this reader. */
const NOT_AN_ANSWER = new Set([401, 403, 407, 408, 425, 429]);

async function readPolicyFile(url: string, signal: AbortSignal): Promise<PolicyFile> {
  const response = await safeFetch(url, {
    signal,
    headers: { Accept: "text/plain" },
    // The host comes from the domain the caller named: robots.txt and blocks are honoured.
    acquisitionMethod: "customer_directed_fetch",
    // Section 3.3: redirects MUST NOT be followed.
    maxRedirects: 0,
    returnOnRedirectCap: true,
  });
  const { status } = response;
  if (status !== 200) {
    await discardBody(response, "MTA-STS policy file status");
    if (status >= 500 || NOT_AN_ANSWER.has(status)) return { failed: `The policy host answered HTTP ${status}, so the policy file could not be read.` };
    return {
      invalid: status >= 300 && status < 400
        ? `The policy file redirects (HTTP ${status}), which mail servers must not follow.`
        : `The policy file is not served: the policy host answered HTTP ${status}.`,
    };
  }
  if (!/^\s*text\/plain\s*(;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await discardBody(response, "MTA-STS policy file type");
    return { invalid: "The policy file is not served as text/plain." };
  }
  return parseMtaStsPolicy(await readTextWithLimit(response, MAX_MTA_STS_POLICY_BYTES, "domain"));
}

function policyFileFailure(err: unknown): PolicyFile {
  // ENOTFOUND, bare from the robots.txt check or wrapped by fetch: an answer about the domain.
  const code = (err as { code?: unknown } | null)?.code ?? (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  if (code === "ENOTFOUND") return { invalid: "The policy host does not exist in DNS, so there is no policy file." };
  if (err instanceof ResourceLimitError) return { failed: "The policy file is larger than 64 KB and was not read." };
  if (err instanceof UrlValidationError || ssrfBlocked(err)) return { failed: "The policy host does not have a public address, so the policy file was not read." };
  if (err instanceof SiteAccessRefusedError) {
    switch (err.block.kind) {
      case "robots_disallow": return { failed: "The policy host's robots.txt does not allow automated reading, so the policy file was not read." };
      case "challenge": return { failed: "The policy host answered with an anti-bot page, so the policy file could not be read." };
      case "robots_unavailable":
        if (err.block.status !== 0) return { failed: `The policy host answered HTTP ${err.block.status} for its robots.txt, so the policy file was not read. Retry later.` };
        return { failed: "The policy host did not answer over a valid https connection (no answer, or a certificate that is not valid), so the policy file could not be read." };
      case "http": return { failed: `The policy host answered HTTP ${err.block.status}, so the policy file could not be read.` };
    }
  }
  if (isCapabilityRefusal(err)) return { failed: "Strale does not read pages from this site, so the policy file was not read." };
  const known = fetchUnavailable("the policy host", err);
  if (!(known instanceof UpstreamUnavailableError)) throw known;
  return { failed: `The policy file could not be read (${known.code ?? "network error"}). Retry later.` };
}

/** One bound for the robots.txt check and the file together. */
async function policyFile(url: string): Promise<PolicyFile> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<PolicyFile>((resolve) => {
    timer = setTimeout(() => {
      resolve({ failed: `The policy host did not answer within ${POLICY_FILE_MS / 1000} seconds. Retry later.` });
      controller.abort();
    }, POLICY_FILE_MS);
  });
  try {
    return await Promise.race([readPolicyFile(url, controller.signal), late]);
  } catch (err) {
    // degraded-ok: every failure is reported with its reason, as invalid or could_not_check; a defect of ours is rethrown.
    return policyFileFailure(err);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkMtaSts(domain: string): Promise<MtaStsFact> {
  const none = { record: null, policy_id: null, policy_url: null, mode: null, mx_patterns: [], max_age_seconds: null, reason: null };
  // No parent lookup: a policy covers its own domain only (section 3).
  const answer = await lookUpTxt(`_mta-sts.${domain}`);
  if ("failed" in answer) return { ...none, status: "could_not_check", reason: answer.failed };
  const picked = pickRecord(answer.records, "MTA-STS", "v=STSv1;", /^v=STSv1;/, /^\s*v\s*=\s*STSv1/i);
  if (picked.found === null) {
    return { ...none, status: picked.record === null ? "not_published" : "invalid", record: picked.record, reason: picked.reason };
  }
  const record = picked.found;
  const id = tagsOf(record)?.get("id") ?? "";
  if (!/^[a-z0-9]{1,32}$/i.test(id)) {
    return { ...none, status: "invalid", record, reason: "The record has no id= tag of 1 to 32 letters and digits." };
  }
  const policy_url = `https://mta-sts.${domain}/.well-known/mta-sts.txt`;
  const found = { ...none, record, policy_id: id, policy_url };
  const file = await policyFile(policy_url);
  if ("failed" in file) return { ...found, status: "could_not_check", reason: file.failed };
  if ("invalid" in file) return { ...found, status: "invalid", reason: file.invalid };
  return { ...found, ...file.policy, status: "present" };
}
