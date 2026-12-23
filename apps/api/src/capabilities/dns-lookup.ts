import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type { MxRecord } from "node:dns";
import { queryName } from "./lib/bounded-dns.js";
import { toBareHost } from "../lib/target-input.js";

// F-0-006 Bucket C: pure DNS resolution on a user-supplied hostname. No
// HTTP fetch; no socket open to the resolved IP. `node:dns` does not
// follow URLs, so there is no private-IP exfiltration surface beyond the
// resolver's own traffic (outside our threat model). validateHost is
// unnecessary here.

registerCapability("dns-lookup", async (input: CapabilityInput) => {
  // First non-empty value: `??` stopped at an empty 'domain' and never read 'hostname'.
  const domain = [input.domain, input.hostname, input.host, input.url, input.task]
    .find((v): v is string => typeof v === "string" && v.trim() !== "")?.trim() ?? "";
  if (!domain) {
    throw inputRefusal("'domain' is required. Provide a domain name (e.g. example.com).", "domain", "Send 'domain' as a DNS hostname such as example.com.");
  }

  // Strip scheme (any case), credentials, path, query, fragment, port, trailing
  // dots and a leading www. — "https://www.Example.COM.:443/x?y" is example.com.
  const cleaned = toBareHost(domain);
  if (!cleaned || !/^[a-z0-9_]([a-z0-9_.-]*[a-z0-9_])?$/.test(cleaned)) {
    throw inputRefusal("'domain' must be a hostname such as example.com.", "domain", "Send 'domain' as a DNS hostname such as example.com, without spaces or a path.");
  }

  const results: Record<string, unknown> = { domain: cleaned };

  // Run all lookups in parallel. A record type the domain does not have comes
  // back empty; a type nobody answered throws, so a partial outage never reads
  // as "this domain has no MX/TXT records". The _dmarc name is asked beside
  // them but judged on its own: it usually does not exist, which says nothing
  // about the domain.
  const dmarcAnswer = queryName([
    { label: "DNS DMARC TXT query", run: (r) => r.resolveTxt(`_dmarc.${cleaned}`) },
  ]).then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
  const { exists, records } = await queryName([
    { label: "DNS A query", run: (r) => r.resolve4(cleaned) },
    { label: "DNS AAAA query", run: (r) => r.resolve6(cleaned) },
    { label: "DNS MX query", run: (r) => r.resolveMx(cleaned) },
    { label: "DNS NS query", run: (r) => r.resolveNs(cleaned) },
    { label: "DNS TXT query", run: (r) => r.resolveTxt(cleaned) },
    { label: "DNS CNAME query", run: (r) => r.resolveCname(cleaned) },
  ]);
  if (!exists) throw new Error(`No DNS records found for "${cleaned}". Domain may not exist.`);
  const [a, aaaa, mx, ns, txt, cname] = records as [string[], string[], MxRecord[], string[], string[][], string[]];

  results.a_records = a;
  results.aaaa_records = aaaa;
  results.mx_records = mx
    .sort((a, b) => a.priority - b.priority)
    .map((r) => ({ priority: r.priority, exchange: r.exchange }));
  results.ns_records = ns;
  results.txt_records = txt.map((r) => r.join(""));
  results.cname_records = cname;

  // Check for common TXT records
  const allTxt = (results.txt_records as string[]).join(" ");
  results.has_spf = allTxt.includes("v=spf1");
  results.has_dmarc = false;

  // Check DMARC separately
  const dmarcResult = await dmarcAnswer;
  if (!dmarcResult.ok) throw dmarcResult.error;
  const dmarc = dmarcResult.value.records[0] as string[][];
  results.has_dmarc = dmarc.some((r) => r.join("").startsWith("v=DMARC1"));
  if (results.has_dmarc) {
    results.dmarc_record = dmarc.map((r) => r.join("")).find((r) => r.startsWith("v=DMARC1")) ?? null;
  }

  // An address, or without one the domain's mail or name servers, is an answer,
  // billed as usual (DEC-20261223-B). TXT or CNAME records alone are not: an
  // alias of a dead name has a CNAME record and nothing else. Every type was
  // answered by here (queryName throws otherwise), so an empty list always means
  // DNS said there are none. "No DNS records found" is how the breaker and the
  // taxonomy recognise this unbilled refusal.
  if ([a, aaaa, mx, ns].every((list) => list.length === 0)) {
    const found = [txt.length > 0 && "TXT", cname.length > 0 && "CNAME"].filter(Boolean);
    throw new Error(found.length > 0
      ? `"${cleaned}" exists but has no address: No DNS records found of type A or AAAA. It has ${found.join(", ")} records.`
      : `No DNS records found for "${cleaned}". Domain may not exist.`);
  }

  return {
    output: results,
    provenance: { source: "dns", fetched_at: new Date().toISOString() },
  };
});
