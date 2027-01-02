import { CapabilityRefusalError, inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { createConnection } from "node:net";
import { MAX_WHOIS_RESPONSE_BYTES, ResourceLimitError, createCappedTextSink } from "../lib/resource-limits.js";
import { toRegistrableDomain } from "../lib/target-input.js";
import { getRdapBase, lookupRdapDomain, type RdapDomainResult } from "../lib/rdap/domain.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { MAX_RETRY_AFTER_MS } from "../lib/retry.js";
import { remainingCallMs } from "../lib/call-cost.js";
import { WHOIS_NOT_REGISTERED, WHOIS_RATE_LIMITED } from "./lib/whois-replies.js";
import { WHOIS_SERVERS } from "./lib/whois-servers.js";

// F-0-006 Bucket D: opens a WHOIS TCP connection to a HARDCODED server
// (lib/whois-servers.ts). The user domain is the query payload only.
// No SSRF surface — the connection target is never user-controlled.

/** Endings whose WHOIS reply this parser reads a date from (or that publish none, see below). */
const WHOIS_FALLBACK_TLDS = new Set([
  "org", "io", "se", "dk", "fi", "de", "nl", "eu", "ch", "at", "be", "ai",
]);

function transportFailure(error: unknown): string {
  const directCode = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  const cause = error instanceof Error ? error.cause : undefined;
  const causeCode = typeof cause === "object" && cause !== null && "code" in cause ? cause.code : undefined;
  const code = String(directCode ?? causeCode ?? "");
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof ResourceLimitError) return "response too large";
  if (code === "ETIMEDOUT" || /timeout|timed out|aborted/i.test(message)) return "timeout";
  if (code === "ECONNREFUSED" || /connection refused/i.test(message)) return "connection refused";
  if (code === "ECONNRESET" || /connection reset/i.test(message)) return "connection reset";
  const status = /HTTP\s+(\d{3})/i.exec(message)?.[1];
  return status ? `HTTP ${status}` : "unavailable";
}

const WHOIS_TIMEOUT_MS = 10_000;
const WHOIS_RETRY_DELAY_MS = 1_000;

function whoisQuery(server: string, domain: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.destroy();
      reject(new Error(`WHOIS registry ${server} failed: timeout`));
    }, WHOIS_TIMEOUT_MS);
    const socket = createConnection(43, server, () => {
      socket.write(domain + "\r\n");
    });
    // Capped (WP12 batch 3): plain TCP from a registry, so the reply size is
    // not ours to choose. The prefix holds every field this parser reads.
    const sink = createCappedTextSink(MAX_WHOIS_RESPONSE_BYTES);
    socket.on("data", (chunk) => {
      if (sink.push(chunk)) {
        clearTimeout(timeout);
        socket.destroy();
        resolve(sink.value());
      }
    });
    socket.on("end", () => { clearTimeout(timeout); resolve(sink.value()); });
    socket.on("error", (err) => {
      clearTimeout(timeout);
      reject(new Error(`WHOIS registry ${server} failed: ${transportFailure(err)}`));
    });
  });
}

/** One WHOIS answer, or why there was none: a lost connection or an empty reply. */
async function askWhois(server: string, domain: string): Promise<{ text: string } | { failure: string; code?: string }> {
  try {
    const text = await whoisQuery(server, domain);
    return text.trim() ? { text } : { failure: `WHOIS registry ${server} failed: empty reply`, code: "empty" };
  } catch (error) {
    // degraded-ok: the failure is returned as `failure`, and the caller throws it.
    return { failure: error instanceof Error ? error.message : `WHOIS registry ${server} failed: unavailable` };
  }
}

/**
 * The rail retries a failed call once, but not when the RDAP registry named a
 * longer wait than it keeps (lib/retry.ts), which would leave a WHOIS server
 * that failed for a moment unasked. Only then is WHOIS asked again here, alone,
 * so the registry that asked us to wait is left alone.
 */
function whoisRetryIsOurs(rdapRetryAfter: number | null): boolean {
  if (rdapRetryAfter === null || rdapRetryAfter * 1000 <= MAX_RETRY_AFTER_MS) return false;
  const needed = WHOIS_RETRY_DELAY_MS + WHOIS_TIMEOUT_MS;
  try {
    return remainingCallMs(needed) >= needed - 1;
  } catch {
    // degraded-ok: no time left is the answer; the first failure is thrown.
    return false;
  }
}

function parseDate(raw: string): Date | null {
  const trimmed = raw.trim();
  const d = new Date(trimmed);
  if (!isNaN(d.getTime())) return d;
  // Try YYYYMMDD format
  const match = trimmed.match(/(\d{4})[-/]?(\d{2})[-/]?(\d{2})/);
  if (match) {
    const d2 = new Date(`${match[1]}-${match[2]}-${match[3]}`);
    if (!isNaN(d2.getTime())) return d2;
  }
  return null;
}

function extractDates(whoisText: string): { created: Date | null; expires: Date | null; registrar: string | null } {
  const lines = whoisText.split("\n");
  let created: Date | null = null;
  let expires: Date | null = null;
  let registrar: string | null = null;

  for (const line of lines) {
    const lower = line.toLowerCase().trim();
    if (!created && (lower.startsWith("creation date:") || lower.startsWith("created:") || lower.startsWith("created date:") || lower.startsWith("registration date:") || lower.startsWith("registered:"))) {
      created = parseDate(line.split(":").slice(1).join(":"));
    }
    if (!expires && (lower.startsWith("registry expiry date:") || lower.startsWith("expiry date:") || lower.startsWith("expires:") || lower.startsWith("expiration date:"))) {
      expires = parseDate(line.split(":").slice(1).join(":"));
    }
    if (!registrar && (lower.startsWith("registrar:") || lower.startsWith("registrar name:"))) {
      registrar = line.split(":").slice(1).join(":").trim() || null;
    }
  }

  return { created, expires, registrar };
}

const REGISTRIES = "domain registration registries";

/**
 * Upstream failures (2026-11-06 swallowed-failures audit, row 27). Transport
 * failures already threw (#975); they now throw `UpstreamUnavailableError` with
 * the same wording. The two answers that still billed a non-answer as
 * `risk_indicator: "unknown"` are decided here:
 *
 *   - A WHOIS reply with no creation date. When the reply says the domain is
 *     not registered, that is the real negative and keeps its output. An empty
 *     reply or a rate-limit notice is no answer and throws. A registry that
 *     never publishes the date (WHOIS_WITHOUT_CREATION_DATE) answered as fully
 *     as it ever will: that is a coverage limit, so it is a refusal (unbilled,
 *     not counted against the capability's health), not an outage. Any other
 *     dateless reply is one this parser cannot use and throws.
 *   - A TLD with neither an RDAP service nor a WHOIS server here, or whose
 *     RDAP record carries no registration event and that has no WHOIS server.
 *     Nothing more can be asked, so it is a refusal, not a billed "unknown".
 */

/**
 * WHOIS servers whose replies never carry a creation date for a registered
 * domain, by the registry's own policy: DENIC (.de) and nic.at (.at) publish
 * only a last-changed date, EURid (.eu) none at all.
 */
const WHOIS_WITHOUT_CREATION_DATE: Record<string, string> = {
  "whois.denic.de": "DENIC (.de)",
  "whois.eu": "EURid (.eu)",
  "whois.nic.at": "nic.at (.at)",
};

function noCreationDateRefusal(registry: string) {
  return inputRefusal(
    `'domain' must be under a registry that publishes creation dates; ${registry} does not publish one, so this domain's age cannot be looked up.`,
    "domain",
    "Send 'domain' under a TLD whose registry publishes creation dates, such as example.com or example.se; for this domain, ask its registrar for the registration date.",
  );
}

/**
 * `retryAfterSeconds` is the wait an RDAP registry named with its HTTP 429. It
 * goes on the error so the rail's one retry (lib/retry.ts) waits that long
 * instead of asking again after a second, or does not retry when the wait is
 * longer than the call allows.
 */
function registriesUnavailable(
  detail: string,
  options: { code?: string; retryable?: boolean } = {},
  retryAfterSeconds: number | null = null,
): UpstreamUnavailableError {
  const err = new UpstreamUnavailableError(REGISTRIES, detail, options);
  return retryAfterSeconds === null ? err : Object.assign(err, { retryAfterSeconds });
}

function unknownResult(domain: string, source: "rdap" | "whois", upstream: string | undefined, note: string) {
  return {
    output: {
      domain, age_days: null, age_years: null, created_date: null,
      registrar: null, expiry_date: null, is_new: null, risk_indicator: "unknown",
      note,
    },
    provenance: { source, ...(upstream ? { upstream } : {}), fetched_at: new Date().toISOString() },
  };
}

function resultFromDates(domain: string, source: "rdap" | "whois", upstream: string, created: Date, expires: Date | null, registrar: string | null) {
  const ageDays = Math.floor((Date.now() - created.getTime()) / (1000 * 60 * 60 * 24));
  const ageYears = Math.round(ageDays / 365.25 * 10) / 10;
  const isNew = ageDays < 30;
  let riskIndicator = "low";
  if (ageDays < 7) riskIndicator = "critical";
  else if (ageDays < 30) riskIndicator = "high";
  else if (ageDays < 180) riskIndicator = "medium";
  return {
    output: {
      domain, created_date: created.toISOString().split("T")[0], age_days: ageDays,
      age_years: ageYears, registrar, expiry_date: expires?.toISOString().split("T")[0] ?? null,
      is_new: isNew, risk_indicator: riskIndicator,
    },
    provenance: { source, upstream, fetched_at: new Date().toISOString() },
  };
}

registerCapability("domain-age-check", async (input: CapabilityInput) => {
  // First non-empty value, reduced to the domain the registry holds:
  // "https://www.Example.COM.:443/x" is example.com (its TLD was "com:443"), and
  // so is "shop.example.com", which the registry would call not registered.
  const typed = [input.domain, input.task, input.url, input.host]
    .find((v): v is string => typeof v === "string" && v.trim() !== "");
  if (!typed) throw inputRefusal("'domain' is required: a hostname such as example.com.", "domain", "Send 'domain' as a DNS hostname such as example.com.");
  const domain = toRegistrableDomain(typed);
  if (!domain) {
    throw inputRefusal(
      "'domain' must be a domain name such as example.com; an ending on its own, an IP address or other text has no registration date.",
      "domain",
      "Send 'domain' as a registrable domain such as example.com or example.com.au.",
    );
  }

  const tld = domain.split(".").pop() ?? "";
  const server = WHOIS_FALLBACK_TLDS.has(tld) ? WHOIS_SERVERS[tld] : undefined;
  let rdapBase: string | null = null;
  let rdapFailure: string | null = null;
  let rdapRetryAfter: number | null = null;
  // The RDAP registry answered, and its record has no registration event.
  let rdapWithoutCreationDate: string | null = null;

  try {
    rdapBase = await getRdapBase(tld);
  } catch (error) {
    // degraded-ok: the failure is kept in rdapFailure; WHOIS answers in its place, or the call throws carrying it.
    // A registry that does not allow our use is thrown at once: no route to it may be tried.
    if (error instanceof CapabilityRefusalError) throw error;
    rdapFailure = `RDAP bootstrap data.iana.org failed: ${transportFailure(error)}`;
  }

  if (rdapBase) {
    try {
      const rdap: RdapDomainResult = await lookupRdapDomain(rdapBase, domain);
      if (rdap.status === "not_found") {
        return unknownResult(domain, "rdap", rdap.host, "Domain is not registered according to the registry RDAP service");
      }
      if (rdap.status === "found" && rdap.created) {
        return resultFromDates(domain, "rdap", rdap.host, rdap.created, rdap.expires, rdap.registrar);
      }
      rdapFailure = `RDAP registry ${rdap.host} failed: no registration event`;
      rdapWithoutCreationDate = rdap.host;
    } catch (error) {
      // degraded-ok: the failure is kept in rdapFailure; WHOIS answers in its place, or the call throws carrying it.
      const host = new URL(rdapBase).hostname;
      rdapFailure = `RDAP registry ${host} failed: ${transportFailure(error)}`;
      rdapRetryAfter = (error as { retryAfterSeconds?: number | null } | null)?.retryAfterSeconds ?? null;
    }
  }

  if (!server) {
    // The registry answered without a registration event and there is no
    // WHOIS server to ask instead: a coverage limit, not an outage.
    if (rdapWithoutCreationDate) throw noCreationDateRefusal(`the .${tld} RDAP registry ${rdapWithoutCreationDate}`);
    if (rdapFailure) throw registriesUnavailable(rdapFailure, {}, rdapRetryAfter);
    throw inputRefusal(
      `'domain' must be under a TLD with an RDAP or WHOIS service Strale can query; .${tld} has neither, so its age cannot be looked up.`,
      "domain",
      "Send 'domain' as a domain under a TLD with a registry RDAP service, such as example.com or example.se.",
    );
  }

  const prefix = rdapFailure ? `${rdapFailure}; ` : "";
  let whois = await askWhois(server, domain);
  if ("failure" in whois && whoisRetryIsOurs(rdapRetryAfter)) {
    await new Promise((resolve) => setTimeout(resolve, WHOIS_RETRY_DELAY_MS));
    whois = await askWhois(server, domain);
  }
  if ("failure" in whois) {
    throw registriesUnavailable(`${prefix}${whois.failure}`, whois.code ? { code: whois.code } : {}, rdapRetryAfter);
  }
  const whoisText = whois.text;
  const { created, expires, registrar } = extractDates(whoisText);

  if (!created && !WHOIS_NOT_REGISTERED.test(whoisText)) {
    if (WHOIS_RATE_LIMITED.test(whoisText)) {
      throw registriesUnavailable(`${prefix}WHOIS registry ${server} failed: rate limited`, { code: "rate_limited" }, rdapRetryAfter);
    }
    const registry = WHOIS_WITHOUT_CREATION_DATE[server];
    if (registry) throw noCreationDateRefusal(registry);
    // The registry answered and its reply carries no creation date: a reply
    // this parser cannot use, and a retry gets the same one.
    throw registriesUnavailable(`${prefix}WHOIS registry ${server} failed: the reply carried no creation date`, {
      code: "unparseable",
      retryable: false,
    });
  }

  if (!created) {
    // The registry says the domain is not registered: the real negative.
    return {
      output: {
        domain, age_days: null, age_years: null, created_date: null,
        registrar, expiry_date: expires?.toISOString().split("T")[0] ?? null,
        is_new: null, risk_indicator: "unknown",
        note: "Domain is not registered according to the registry WHOIS service",
      },
      provenance: { source: "whois", upstream: server, fetched_at: new Date().toISOString() },
    };
  }

  return resultFromDates(domain, "whois", server, created, expires, registrar);
});
