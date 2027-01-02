import { registerCapability, type CapabilityInput } from "./index.js";
import { createConnection } from "node:net";
import { MAX_WHOIS_RESPONSE_BYTES, createCappedTextSink } from "../lib/resource-limits.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { MAX_RETRY_AFTER_MS } from "../lib/retry.js";
import { requireHost, toBareHost, toRegistrableDomain } from "../lib/target-input.js";
import { lookupRdapRegistration, type RdapRegistration } from "../lib/rdap/domain.js";
import { REVIEWED_RDAP, type RdapRegistry } from "../lib/rdap/registries.js";
import { endingNotCovered, isStoppedEnding, whoisNotOffered } from "../lib/rdap/stopped-endings.js";
import { WHOIS_SERVERS } from "./lib/whois-servers.js";
import { WHOIS_NOT_REGISTERED, WHOIS_RATE_LIMITED, WHOIS_REFUSED } from "./lib/whois-replies.js";

// F-0-006 Bucket D: opens a WHOIS TCP connection to a HARDCODED server
// (lib/whois-servers.ts). The user domain is the query payload
// only; the TCP target is never user-controlled.

// Upstream failures (2026-11-06 swallowed-failures audit, row 28). A WHOIS
// reply is billed only when it is the registry's answer about the domain:
//   - The TLD's registry server is asked and nothing else. There used to be
//     a fallback to whois.iana.org, for a failed registry server and for any
//     TLD missing below, but IANA answers about the TLD, not the domain, so
//     its record (the TLD's own creation date, say) was billed as the
//     domain's. A registry server that fails now throws, unbilled, and a TLD
//     with no registry server here is a refusal (a coverage limit).
//   - A reply with no field this parser reads that is a rate-limit or
//     refusal notice is no answer and throws, unbilled. A "not registered"
//     reply is the real negative and is returned as before. Any other reply
//     with no parsed field is still returned, raw, because some registries
//     (JPRS for .jp, say) answer in a format this parser does not split.

//
// RDAP first (2026-12-24). Where the registry runs an official RDAP service
// whose terms we may use (lib/rdap/registries.ts), that is asked, over HTTPS,
// and WHOIS is asked only when RDAP did not answer at all: a timeout, a lost
// connection, a 5xx. A 401, 403 or 429 is the registry declining, and asking
// the same registry by another route would be getting around it
// (DEC-20261023-A), so the call fails there, unbilled. .com and .net never go
// to WHOIS (lib/whois-servers.ts has no server for them). Every ending without
// RDAP here still does.

/** Keys (lower-cased) whose value is the registrar's name itself. */
const REGISTRAR_NAME_KEYS = new Set(["registrar", "sponsoring registrar", "registrar name"]);

/**
 * Keys that mention the registrar but hold one of its details: its WHOIS
 * server, URL, IANA id, abuse contact, or a date such as "Registrar
 * Registration Expiration Date" (review round 5). Never the registrar's name.
 */
const REGISTRAR_DETAIL_KEY = /whois|server|url|abuse|iana|\bid\b|phone|email|contact|date|expir|creat|updat/;

registerCapability("whois-lookup", async (input: CapabilityInput) => {
  const typed = String(input.domain ?? input.task ?? "").trim();
  if (!typed) {
    throw new Error("'domain' is required. Provide a domain name (e.g. example.com).");
  }

  requireHost(toBareHost(typed), "domain", typed);
  // From the text as typed: it drops one leading `www.` itself.
  const cleaned = toRegistrableDomain(typed);
  if (!cleaned) {
    throw inputRefusal(
      "'domain' must be a domain name such as example.com; an ending on its own, an IP address or other text cannot be looked up.",
      "domain",
      "Send 'domain' as a registrable domain such as example.com or example.com.au.",
    );
  }
  const tld = cleaned.slice(cleaned.lastIndexOf(".") + 1);
  if (isStoppedEnding(tld)) throw endingNotCovered(tld);
  const rdap = REVIEWED_RDAP[tld];
  const server = WHOIS_SERVERS[tld];
  if (!rdap && !server) {
    throw inputRefusal(
      `'domain' must be under an ending whose registry Strale can ask; .${tld} is not one of them, so this domain cannot be looked up.`,
      "domain",
      "Send 'domain' under a supported ending, such as .com, .net, .org, .io, .ai, .dev, .app, .se, .de or .eu.",
      whoisNotOffered(tld),
    );
  }

  if (rdap) {
    try {
      const registration = await lookupRdapRegistration(rdap.base, cleaned);
      return rdapResult(cleaned, rdap, registration);
    } catch (error) {
      // degraded-ok: rethrown as an unbilled failure unless WHOIS may be asked instead.
      const { httpStatus, retryAfterSeconds } = error as { httpStatus?: number; retryAfterSeconds?: number | null };
      const declined = httpStatus === 401 || httpStatus === 403 || httpStatus === 429;
      if (declined || !server) {
        throw rdapFailure(new URL(rdap.base).hostname, httpStatus ?? null, retryAfterSeconds ?? null, error);
      }
    }
  }

  const rawText = await queryWhois(server, cleaned);

  // Parse common WHOIS fields
  const output: Record<string, unknown> = {
    domain: cleaned,
    raw_whois: rawText.slice(0, 3000),
  };

  // The registrar is the value of the "Registrar" line itself. A .com or
  // .net record lists "Registrar WHOIS Server" first, and taking the first
  // key that merely contains "registrar" billed the registrar's WHOIS host
  // name as the registrar (PR #1018 review round 4, T4). A key naming the
  // registrar outright wins over any looser match, wherever it appears.
  let registrarNamed = false;
  const lines = rawText.split("\n");
  for (const line of lines) {
    const [key, ...valueParts] = line.split(":");
    if (!key || valueParts.length === 0) continue;
    const k = key.trim().toLowerCase();
    const v = valueParts.join(":").trim();
    if (!v) continue;

    if (REGISTRAR_NAME_KEYS.has(k)) {
      if (!registrarNamed) output.registrar = v;
      registrarNamed = true;
    } else if (k.includes("registrar") && !REGISTRAR_DETAIL_KEY.test(k) && !output.registrar) {
      output.registrar = v;
    } else if ((k.includes("creation") || k.includes("created") || k === "registered") && !output.created) {
      output.created = v;
    } else if ((k.includes("expir") || k.includes("renewal") || k === "expires") && !output.expires) {
      output.expires = v;
    } else if ((k.includes("updated") || k.includes("modified") || k.includes("last update")) && !output.updated) {
      output.updated = v;
    } else if (k.includes("name server") || k.includes("nserver") || k.includes("nameserver")) {
      if (!output.name_servers) output.name_servers = [];
      (output.name_servers as string[]).push(v.toLowerCase());
    } else if (k.includes("status") || k.includes("domain status")) {
      if (!output.statuses) output.statuses = [];
      (output.statuses as string[]).push(v);
    } else if ((k.includes("registrant") && k.includes("name")) || (k === "holder" && !output.registrant)) {
      output.registrant = v;
    } else if (k.includes("registrant") && k.includes("country") && !output.registrant_country) {
      output.registrant_country = v;
    }
  }

  // For .se domains, Whois format is different
  if (tld === "se" && !output.registrar) {
    const regMatch = rawText.match(/registrar:\s*(.+)/i);
    if (regMatch) output.registrar = regMatch[1].trim();
  }

  // Nothing parsed beyond the domain and the raw text, and the reply is not
  // the "not registered" negative: a rate-limit or refusal notice is the
  // registry declining to answer, not an answer.
  const parsedAny = Object.keys(output).some((k) => k !== "domain" && k !== "raw_whois");
  if (!parsedAny && !WHOIS_NOT_REGISTERED.test(rawText)) {
    if (WHOIS_RATE_LIMITED.test(rawText)) {
      throw new UpstreamUnavailableError(registry(server), "the registry is rate-limiting queries; retry shortly.", {
        code: "rate_limited",
      });
    }
    if (WHOIS_REFUSED.test(rawText)) {
      throw new UpstreamUnavailableError(registry(server), "the registry refused the query.", {
        code: "refused",
        retryable: false,
      });
    }
  }

  // Said only when the reply shows it: some registries answer in a format this
  // parser does not split, and then neither is known.
  if (output.created || output.expires || output.registrar || output.name_servers) output.registered = true;
  else if (WHOIS_NOT_REGISTERED.test(rawText)) output.registered = false;

  return {
    output,
    provenance: { source: `whois (${server})`, fetched_at: new Date().toISOString() },
  };
});

/** "client transfer prohibited" to the form WHOIS uses: "clientTransferProhibited https://icann.org/epp#...". */
function eppStatus(status: string): string {
  const words = status.trim().toLowerCase();
  // RFC 8056: RDAP's "active" is EPP's "ok".
  const code = words === "active" ? "ok" : words.replace(/ +([a-z])/g, (_, c: string) => c.toUpperCase());
  return `${code} https://icann.org/epp#${code}`;
}

/** WHOIS's date form, without RDAP's milliseconds, so a monitor sees no change when the source does. */
const whoisDate = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, "Z");

/** The RDAP record under the keys, and in the formats, a WHOIS answer has. `raw_whois` is built from these fields. */
function rdapResult(domain: string, registry: RdapRegistry, found: RdapRegistration | null) {
  const host = new URL(registry.base).hostname;
  const header = [
    `% From the registry's RDAP service (${host}), written as WHOIS lines by Strale. Contact details are left out.`,
    `% Terms of use: ${registry.terms}`,
  ];
  const provenance = { source: `rdap (${host})`, fetched_at: new Date().toISOString() };
  if (!found) {
    const raw = [...header, `No match for "${domain}".`].join("\r\n");
    return { output: { domain, registered: false, raw_whois: raw }, provenance };
  }

  const created = found.created ? whoisDate(found.created) : null;
  const expires = found.expires ? whoisDate(found.expires) : null;
  const updated = found.updated ? whoisDate(found.updated) : null;
  const statuses = found.statuses.map(eppStatus);

  const raw = [
    ...header,
    `Domain Name: ${domain}`,
    ...(updated ? [`Updated Date: ${updated}`] : []),
    ...(created ? [`Creation Date: ${created}`] : []),
    ...(expires ? [`Registry Expiry Date: ${expires}`] : []),
    ...(found.registrar ? [`Registrar: ${found.registrar}`] : []),
    ...(found.registrarIanaId ? [`Registrar IANA ID: ${found.registrarIanaId}`] : []),
    ...statuses.map((s) => `Domain Status: ${s}`),
    ...found.nameServers.map((ns) => `Name Server: ${ns}`),
  ].join("\r\n");
  return {
    output: {
      domain,
      registered: true,
      raw_whois: raw.slice(0, 3000),
      ...(found.registrar ? { registrar: found.registrar } : {}),
      ...(created ? { created } : {}),
      ...(expires ? { expires } : {}),
      ...(updated ? { updated } : {}),
      ...(found.nameServers.length > 0 ? { name_servers: found.nameServers } : {}),
      ...(statuses.length > 0 ? { statuses } : {}),
    },
    provenance,
  };
}

/** An RDAP failure in words that say what happened, carrying the wait the registry asked for (lib/retry.ts reads it). */
function rdapFailure(host: string, status: number | null, retryAfterSeconds: number | null, cause: unknown) {
  const [detail, code] =
    status === 429
      ? [`the registry is rate-limiting queries; ${retryAdvice(retryAfterSeconds)}.`, "rate_limited"]
      : status === 401 || status === 403
        ? ["the registry refused the query.", "refused"]
        : ["the registry did not give a usable answer; retry shortly.", status ? `HTTP ${status}` : null];
  const error = new UpstreamUnavailableError(`RDAP registry ${host}`, detail as string, {
    code,
    retryable: code !== "refused",
    cause,
  });
  return retryAfterSeconds === null ? error : Object.assign(error, { retryAfterSeconds });
}

/** A registry can ask for most of a day, and "shortly" would then be false. */
function retryAdvice(seconds: number | null): string {
  if (seconds === null || seconds * 1000 <= MAX_RETRY_AFTER_MS) return "retry shortly";
  const [amount, unit] =
    seconds < 120 ? [seconds, "seconds"] : seconds < 7200 ? [Math.ceil(seconds / 60), "minutes"] : [Math.ceil(seconds / 3600), "hours"];
  return `it asks for a wait of ${amount} ${unit} before the next one`;
}

function registry(server: string): string {
  return `WHOIS registry ${server}`;
}

function queryWhois(server: string, domain: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.destroy();
      reject(new UpstreamUnavailableError(registry(server), "timeout; retry shortly.", { code: "timeout" }));
    }, 10000);

    const socket = createConnection(43, server, () => {
      socket.write(`${domain}\r\n`);
    });

    // Capped (WP12 batch 3): plain TCP from a registry, so the reply size is
    // not ours to choose, and this file turns every Name Server / Status line
    // into an output array entry. The prefix holds every field parsed below.
    const sink = createCappedTextSink(MAX_WHOIS_RESPONSE_BYTES);
    socket.on("data", (chunk) => {
      if (sink.push(chunk)) {
        clearTimeout(timeout);
        socket.destroy();
        resolve(sink.value());
      }
    });
    socket.on("end", () => {
      clearTimeout(timeout);
      const data = sink.value();
      if (!data.trim()) {
        reject(new UpstreamUnavailableError(registry(server), "empty reply; retry shortly.", { code: "empty" }));
      } else {
        resolve(data);
      }
    });
    socket.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timeout);
      const code = typeof err.code === "string" ? err.code : null;
      reject(
        new UpstreamUnavailableError(registry(server), `network error${code ? ` (${code})` : ""}; retry shortly.`, {
          code,
          cause: err,
        }),
      );
    });
  });
}
