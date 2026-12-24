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
 *   invalid          something is published that breaks the standard, so mail
 *                    servers must not use it, or are advised not to
 *   could_not_check  no answer was obtained, so nothing is known
 *
 * could_not_check does not fail the call: SPF, DMARC and DKIM are the tool's
 * main answer and stay as they were. It is never reported as not_published.
 */
import { Resolver } from "node:dns/promises";
import { getDomain } from "tldts";
import { remainingCallMs } from "../../lib/call-cost.js";
import { isCapabilityRefusal } from "../../lib/capability-refusal.js";
import { MAX_MTA_STS_POLICY_BYTES, readTextWithLimit, ResourceLimitError } from "../../lib/resource-limits.js";
import { assertRobotsAllowed } from "../../lib/robots-txt.js";
import { discardBody, safeFetch } from "../../lib/safe-fetch.js";
import { SiteAccessRefusedError } from "../../lib/site-access.js";
import { assertTargetAllowed } from "../../lib/tos-blocklist.js";
import { fetchUnavailable, isDnsNegative, ssrfBlocked, UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { UrlValidationError, validateUrl } from "../../lib/url-validator.js";

/** c-ares would otherwise hold a silent name for 20 seconds and more. */
const QUERY = { timeout: 2000, tries: 2 };
/** The most one DNS lookup may take. */
const DNS_MS = 6_500;
/** The most one fact may take, all its DNS lookups and the policy file together. */
export const FACT_MS = 8_000;
/** Kept back from the caller's time limit: SPF, DMARC and DKIM must not be lost to a slow policy host. */
const RESERVE_MS = 500;
/** RFC 8461 section 3.2. */
const MAX_MAX_AGE = 31_557_600;

type Lookup = { records: string[] } | { failed: string };

/** When the fact that starts now must be done: FACT_MS from now, or sooner when the call has less time left. */
function deadline(): number {
  try {
    return Date.now() + Math.min(FACT_MS, remainingCallMs(FACT_MS + RESERVE_MS) - RESERVE_MS);
  } catch {
    // degraded-ok: no time left, so every lookup below reads could_not_check.
    return Date.now();
  }
}

async function lookUpTxt(name: string, until: number): Promise<Lookup> {
  const ms = Math.min(DNS_MS, until - Date.now());
  if (ms <= 0) return { failed: `There was no time left to look up ${name}. Retry later.` };
  const resolver = new Resolver(QUERY);
  const timer = setTimeout(() => resolver.cancel(), ms);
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

/**
 * The `name=value` parts of a semicolon-separated record.
 *
 * MTA-STS (RFC 8461 section 3.1) and TLS-RPT (RFC 8460 section 3) allow no
 * white space around the "=". BIMI takes DKIM's tag list (RFC 6376 section
 * 3.2): white space is allowed there, a repeated name is not. An empty part,
 * such as a doubled semicolon, is skipped in all three.
 *
 * `tags` holds the first of a repeated name. TLS-RPT allows more than one rua=
 * and all of them count, so it reads `pairs`, which holds every part in order.
 */
function tagsOf(record: string, syntax: "bimi" | "strict"): { tags: Map<string, string>; pairs: [string, string][] } | { problem: string } {
  const tags = new Map<string, string>();
  const pairs: [string, string][] = [];
  for (const raw of record.split(";")) {
    const part = raw.trim();
    if (part === "") continue;
    const at = part.indexOf("=");
    if (at < 1) return { problem: `The record has a part that is not a name=value pair: "${part.slice(0, 60)}".` };
    const name = part.slice(0, at).trimEnd();
    const value = part.slice(at + 1).trimStart();
    if (syntax === "strict" && name.length + 1 + value.length !== part.length) {
      return { problem: `The record has a space beside the "=" of ${name}, which the standard does not allow.` };
    }
    pairs.push([name, value]);
    if (!tags.has(name)) tags.set(name, value);
    else if (syntax === "bimi") return { problem: `The record has the tag ${name}= more than once.` };
  }
  return { tags, pairs };
}

/** Quotation marks typed into a DNS form that adds its own, escaped or not. */
const QUOTES = /^\s*(?:\\?["'])+\s*/;

/**
 * The one usable record among the TXT answers. `like` finds records that are
 * meant to be this kind; `exact` is what the standard accepts. A record that is
 * only `like` is ignored by mail servers, which is worth saying: "invalid".
 *
 * `alone` is the grammar of MTA-STS and TLS-RPT, which allows white space
 * before the first semicolon. Among several TXT records both standards discard
 * those that do not begin with the exact prefix, so it counts only for one
 * that is alone.
 */
function pickRecord(records: string[], label: string, prefix: string, exact: RegExp, like: RegExp, alone = exact):
  | { found: string }
  | { found: null; several: boolean; record: string | null; reason: string | null } {
  const usable = records.filter((r) => (records.length === 1 ? alone : exact).test(r));
  if (usable.length === 1) return { found: usable[0]! };
  if (usable.length > 1) {
    return { found: null, several: true, record: usable[0]!, reason: `${usable.length} ${label} records are published; mail servers ignore them all unless there is exactly one.` };
  }
  const near = records.find((r) => like.test(r.replace(QUOTES, "")));
  if (near === undefined) return { found: null, several: false, record: null, reason: null };
  const reason = QUOTES.test(near)
    ? "The record is published with quotation marks as part of its text, so mail servers ignore it."
    : `The record does not begin with "${prefix}", so mail servers ignore it.`;
  return { found: null, several: false, record: near, reason };
}

/** Written out in full, on a host with a dot. URL parsing alone would accept "https:logo.svg" and two addresses joined by a comma. */
function isHttpsUrl(value: string): boolean {
  return /^https:\/\/[^\s,]+$/i.test(value) && URL.canParse(value) && new URL(value).hostname.includes(".");
}

/** Section 4.3.2: an l= address with another image suffix is an error. Only SVG and SVGZ are allowed. */
const OTHER_IMAGE = /\.(?:a?png|jpe?g|jfif|gif|webp|avif|bmp|ico|tiff?|hei[cf]|jxl|eps|pdf)$/i;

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
  const until = deadline();
  // Section 7.2: a record that does not start with this version's tag is
  // discarded, and a subdomain left without one uses its organizational
  // domain's. Private suffixes count: a site on a shared hosting domain does
  // not speak for the host.
  const parent = getDomain(domain, { allowPrivateDomains: true });
  let discarded: { name: string; record: string; reason: string } | null = null;
  for (const name of parent && parent !== domain ? [domain, parent] : [domain]) {
    const answer = await lookUpTxt(`default._bimi.${name}`, until);
    if ("failed" in answer) return { ...none, status: "could_not_check", reason: answer.failed };
    const picked = pickRecord(answer.records, "BIMI", "v=BIMI1;", /^v\s*=\s*BIMI1\s*(;|$)/, /^\s*v\s*=\s*BIMI1/i);
    if (picked.found === null) {
      if (picked.several) return { ...none, inherited_from: name === domain ? null : name, status: "invalid", record: picked.record, reason: picked.reason };
      if (picked.record !== null) discarded ??= { name, record: picked.record, reason: picked.reason! };
      continue;
    }
    const fact = readBimi(picked.found);
    if (name === domain) return { ...none, ...fact };
    const note = discarded && `${domain} has a record of its own that mail servers ignore, because it does not begin with "v=BIMI1;".`;
    return { ...none, ...fact, inherited_from: name, reason: [fact.reason, note].filter(Boolean).join(" ") || null };
  }
  if (discarded) {
    return { ...none, status: "invalid", record: discarded.record, inherited_from: discarded.name === domain ? null : discarded.name, reason: discarded.reason };
  }
  return { ...none, status: "not_published" };
}

function readBimi(record: string): Pick<BimiFact, "status" | "record" | "reason"> & Partial<BimiFact> {
  const invalid = (reason: string) => ({ status: "invalid" as const, record, reason });
  const parsed = tagsOf(record, "bimi");
  if ("problem" in parsed) return invalid(parsed.problem);
  const { tags } = parsed;
  const logo = tags.get("l");
  const certificate = tags.get("a") || null;
  if (logo === undefined) return invalid("The record has no l= tag, which must name the logo.");
  if (certificate !== null && !isHttpsUrl(certificate)) return invalid("The a= tag is not one complete https address.");
  if (logo === "" && certificate !== null) {
    // Sections 4.3.1 and 7.5: only a record with both addresses empty declines.
    return {
      status: "present", record, logo_url: null, certificate_url: certificate,
      reason: "The record names a certificate but no logo address; some mailbox providers take the logo from the certificate.",
    };
  }
  if (logo === "") {
    // Section 4.4: lps= sends sender addresses to selectors of their own, all of them when it is empty.
    const others = tags.get("lps") === "" ? "each sender address may have a record of its own" : "some sender addresses may have records of their own";
    return {
      status: "declined", record,
      reason: tags.has("lps") ? `Declined for the default selector only: with lps=, ${others}, which are not checked.` : null,
    };
  }
  if (!isHttpsUrl(logo)) return invalid("The l= tag is not one complete https address.");
  const { pathname } = new URL(logo);
  if (OTHER_IMAGE.test(pathname)) return invalid("The logo is not an SVG file (.svg or .svgz), the only format BIMI allows.");
  return {
    status: "present", record, logo_url: logo, certificate_url: certificate,
    reason: /\.svgz?$/i.test(pathname) ? null : "The logo's address does not end in .svg or .svgz. BIMI allows only SVG, and the file was not opened.",
  };
}

// ─── TLS-RPT ────────────────────────────────────────────────────────────────

export interface TlsRptFact {
  status: "present" | "not_published" | "invalid" | "could_not_check";
  record: string | null;
  report_to: string[];
  reason: string | null;
}

const REPORT_ADDRESS = /^(mailto:|https:\/\/)\S+$/i;

export async function checkTlsRpt(domain: string): Promise<TlsRptFact> {
  const none = { record: null, report_to: [], reason: null };
  const answer = await lookUpTxt(`_smtp._tls.${domain}`, deadline());
  if ("failed" in answer) return { ...none, status: "could_not_check", reason: answer.failed };
  const picked = pickRecord(answer.records, "TLS-RPT", "v=TLSRPTv1;", /^v=TLSRPTv1;/, /^\s*v\s*=\s*TLSRPTv1/i, /^v=TLSRPTv1[ \t]*;/);
  if (picked.found === null) {
    return { ...none, status: picked.record === null ? "not_published" : "invalid", record: picked.record, reason: picked.reason };
  }
  const parsed = tagsOf(picked.found, "strict");
  if ("problem" in parsed) return { ...none, status: "invalid", record: picked.found, reason: parsed.problem };
  const addresses = parsed.pairs.filter(([name]) => name === "rua").flatMap(([, value]) => value.split(",")).map((uri) => uri.trim()).filter((uri) => uri !== "");
  const targets = addresses.filter((uri) => REPORT_ADDRESS.test(uri));
  const skipped = addresses.filter((uri) => !REPORT_ADDRESS.test(uri));
  if (targets.length === 0) {
    return { ...none, status: "invalid", record: picked.found, reason: "The record has no rua= tag with a mailto: or https: address to send reports to." };
  }
  return {
    status: "present", record: picked.found, report_to: targets,
    reason: skipped.length === 0 ? null
      : `Left out of report_to, because it is not a complete mailto: or https: address: ${skipped.map((uri) => `"${uri.slice(0, 60)}"`).join(", ")}.`,
  };
}

// ─── MTA-STS ────────────────────────────────────────────────────────────────

export interface MtaStsFact {
  status: "present" | "not_published" | "invalid" | "could_not_check";
  record: string | null;
  policy_id: string | null;
  /** Null unless the file itself was requested. */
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

const NOT_PUBLIC = "The policy host does not have a public address, so the policy file was not read.";

/** Statuses that say nothing about the file: the server failed, or refused this reader. */
const NOT_AN_ANSWER = new Set([401, 403, 407, 408, 425, 429, 451]);

/**
 * How far the read has come: the host and its robots.txt are being checked, the
 * file has been requested, or its answer has begun. The reason and policy_url
 * depend on it.
 */
interface Progress { stage: "checking" | "requested" | "answering" }

async function readPolicyFile(url: string, signal: AbortSignal, progress: Progress): Promise<PolicyFile> {
  // safeFetch makes the same three checks. They are made here first so that a
  // refusal is known to come before the request, and an address refused by the
  // robots.txt check to be one that robots.txt redirects to.
  try {
    assertTargetAllowed(url);
    await validateUrl(url);
  } catch (err) {
    // degraded-ok: both refusals are reported as could_not_check; anything else is rethrown.
    if (err instanceof UrlValidationError) return { failed: NOT_PUBLIC };
    if (isCapabilityRefusal(err)) return { failed: "Strale does not read pages from this site, so the policy file was not read." };
    throw err;
  }
  await assertRobotsAllowed(url);
  signal.throwIfAborted();
  progress.stage = "requested";
  const response = await safeFetch(url, {
    signal,
    // Called when the headers are in, before safeFetch looks at the body. After a failure it changes nothing: see below.
    onRequestTiming: () => { progress.stage = "answering"; },
    headers: { Accept: "text/plain" },
    // The host comes from the domain the caller named: robots.txt and blocks are honoured.
    acquisitionMethod: "customer_directed_fetch",
    // Section 3.3: redirects MUST NOT be followed.
    maxRedirects: 0,
    returnOnRedirectCap: true,
  }).catch((err: unknown) => {
    // The request failed before an answer began.
    progress.stage = "requested";
    throw err;
  });
  progress.stage = "answering";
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
    // Section 3.2: senders SHOULD check the type.
    return { invalid: "The policy file is not served as text/plain, and mail servers are advised to refuse any other type." };
  }
  return parseMtaStsPolicy(await readTextWithLimit(response, MAX_MTA_STS_POLICY_BYTES, "domain"));
}

/** Nothing was sent to the policy host: its name or address was refused, or found to be missing, before a connection was made. */
function neverSent(err: unknown): boolean {
  if (err instanceof UrlValidationError || ssrfBlocked(err)) return true;
  if (err instanceof SiteAccessRefusedError && err.block.kind.startsWith("robots")) return true;
  return [err, (err as { cause?: unknown } | null)?.cause].some((e) => ["ENOTFOUND", "EAI_AGAIN"].includes(String((e as { code?: unknown } | null | undefined)?.code)));
}

function policyFileFailure(err: unknown, host: string, stage: Progress["stage"]): PolicyFile {
  // Bare from the robots.txt check, or wrapped by fetch.
  const failure = ((err as { code?: unknown } | null)?.code ? err : (err as { cause?: unknown } | null)?.cause) as { code?: unknown; hostname?: unknown } | null | undefined;
  if (failure?.code === "ENOTFOUND" && failure.hostname === host) {
    // An answer about the domain, not a failure to get one.
    return { invalid: "The policy host has no address in DNS, so there is no policy file." };
  }
  if (failure?.code === "ENOTFOUND" && typeof failure.hostname === "string") {
    return { failed: "The policy host's robots.txt redirects to a host that has no address in DNS, so the policy file was not read." };
  }
  if (err instanceof ResourceLimitError) return { failed: "The policy file is larger than 64 KB and was not read." };
  if (ssrfBlocked(err) || (stage !== "checking" && err instanceof UrlValidationError)) return { failed: NOT_PUBLIC };
  if (err instanceof SiteAccessRefusedError) {
    switch (err.block.kind) {
      case "robots_disallow": return { failed: "The policy host's robots.txt does not allow automated reading, so the policy file was not read." };
      case "challenge": return { failed: "The policy host answered with an anti-bot page, so the policy file could not be read." };
      case "robots_unavailable":
        if (err.block.status !== 0) return { failed: `The policy host's robots.txt gave HTTP ${err.block.status}, so the policy file was not read. Retry later.` };
        return { failed: "The policy host's robots.txt could not be read (no answer, too many redirects, or a certificate that is not valid), so the policy file was not read." };
      case "http": return { failed: `The policy host answered HTTP ${err.block.status}, so the policy file could not be read.` };
    }
  }
  if (err instanceof UrlValidationError || isCapabilityRefusal(err)) {
    return { failed: "The policy host's robots.txt redirects to an address that Strale does not read, so the policy file was not read." };
  }
  const known = fetchUnavailable("the policy host", err);
  if (!(known instanceof UpstreamUnavailableError)) throw known;
  const code = known.code ?? "network error";
  if (stage === "answering") return { failed: `The policy host did not finish answering (${code}). Retry later.` };
  return { failed: `The policy file could not be read (${code}). Retry later.` };
}

const OUT_OF_TIME: Record<Progress["stage"], string> = {
  checking: "The policy host's address and robots.txt could not be checked",
  requested: "The policy host did not answer",
  answering: "The policy host did not finish answering",
};

/** One bound for the robots.txt check and the file together. `requested`: was the file itself asked for? */
async function policyFile(url: string, ms: number): Promise<{ file: PolicyFile; requested: boolean }> {
  const progress: Progress = { stage: "checking" };
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<PolicyFile>((resolve) => {
    timer = setTimeout(() => {
      resolve({ failed: `${OUT_OF_TIME[progress.stage]} within the ${(ms / 1000).toFixed(1)} seconds left for it. Retry later.` });
      controller.abort();
    }, ms);
  });
  try {
    const file = await Promise.race([readPolicyFile(url, controller.signal, progress), late]);
    return { file, requested: progress.stage !== "checking" };
  } catch (err) {
    // degraded-ok: every failure is reported with its reason, as invalid or could_not_check; a defect of ours is rethrown.
    return {
      file: policyFileFailure(err, new URL(url).hostname, progress.stage),
      requested: progress.stage !== "checking" && !neverSent(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkMtaSts(domain: string): Promise<MtaStsFact> {
  const none = { record: null, policy_id: null, policy_url: null, mode: null, mx_patterns: [], max_age_seconds: null, reason: null };
  const until = deadline();
  // No parent lookup: a policy covers its own domain only (section 3).
  const answer = await lookUpTxt(`_mta-sts.${domain}`, until);
  if ("failed" in answer) return { ...none, status: "could_not_check", reason: answer.failed };
  const picked = pickRecord(answer.records, "MTA-STS", "v=STSv1;", /^v=STSv1;/, /^\s*v\s*=\s*STSv1/i, /^v=STSv1[ \t]*;/);
  if (picked.found === null) {
    return { ...none, status: picked.record === null ? "not_published" : "invalid", record: picked.record, reason: picked.reason };
  }
  const record = picked.found;
  const parsed = tagsOf(record, "strict");
  if ("problem" in parsed) return { ...none, status: "invalid", record, reason: parsed.problem };
  // The extension fields: section 3.1 allows no "=", space or control character in them.
  const odd = [...parsed.tags].find(([name, value]) => name !== "id" && !(/^[a-z0-9][\w.-]{0,31}$/i.test(name) && /^[\x21-\x3a\x3c\x3e-\x7e]+$/.test(value)));
  if (odd) return { ...none, status: "invalid", record, reason: `The record's ${odd[0].slice(0, 60)} field is not written the way the standard allows.` };
  const id = parsed.tags.get("id");
  if (id === undefined) return { ...none, status: "invalid", record, reason: "The record has no id= tag." };
  if (!/^[a-z0-9]{1,32}$/i.test(id)) return { ...none, status: "invalid", record, reason: "The id= tag is not 1 to 32 letters and digits." };
  const url = `https://mta-sts.${domain}/.well-known/mta-sts.txt`;
  const ms = until - Date.now();
  if (ms <= 0) return { ...none, record, policy_id: id, status: "could_not_check", reason: "There was no time left to read the policy file. Retry later." };
  const { file, requested } = await policyFile(url, ms);
  const found = { ...none, record, policy_id: id, policy_url: requested ? url : null };
  if ("failed" in file) return { ...found, status: "could_not_check", reason: file.failed };
  if ("invalid" in file) return { ...found, status: "invalid", reason: file.invalid };
  return { ...found, ...file.policy, status: "present" };
}
