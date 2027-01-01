import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import dns, { Resolver } from "node:dns/promises";
import { log } from "../lib/log.js";
import { requireHost, toBareHost } from "../lib/target-input.js";
import { dnsOrEmpty } from "./lib/bounded-dns.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

// F-0-006 Bucket C: pure DNS resolution (MX, SPF, DMARC records) on the
// user's email domain. No HTTP fetch, no socket to the resolved IP.
// validateHost not required.


// Common DKIM selectors to probe
const DKIM_SELECTORS = [
  "google",
  "default",
  "selector1",
  "selector2",
  "k1",
  "dkim",
  "mail",
];

// Every DNS lookup below goes through dnsOrEmpty: a record the domain does not
// have reads as absent, and a resolver that could not answer throws (unbilled,
// retried) instead of reading as "no SPF / no DMARC". The one exception is the
// blocklist, whose failure is reported as unknown (step 6).

// The only blocklist this tool may ask. Spamhaus' public servers are for
// non-commercial use, and Barracuda's terms could not be read, so neither is
// queried; both are in PROHIBITED_UPSTREAM_HOSTS (lib/vendor-terms.ts). Record
// a list's terms there before adding it here.
const DNSBL = "bl.spamcop.net";
const BLOCKLIST_POINTS = 20;

// The lookup has its own bounds. On the c-ares defaults a silent list holds the
// call for about 21 seconds (lib/bounded-dns.ts), most of the 30 it has. The
// waits double and repeat per name server, so the whole lookup has an end too.
const DNSBL_QUERY = { timeout: 2000, tries: 2 };
const DNSBL_TOTAL_MS = 6_500;

/** A listing is an answer in 127/8, apart from loopback itself and the 127.255.255.x refusals. */
const isListing = (answer: string): boolean =>
  answer.startsWith("127.") && answer !== "127.0.0.1" && !answer.startsWith("127.255.255.");

/**
 * Whether SpamCop lists this IPv4 address. SpamCop documents 127.0.0.2 as the
 * "listed" answer and NXDOMAIN as "not listed". 127.255.255.x is how a list
 * refuses a query; 127.0.0.1 and any address outside 127/8 come from something
 * other than the list (a resolver that blocks or rewrites answers, a lapsed
 * zone). None of those is a listing, so they throw.
 */
async function isListed(ip: string): Promise<boolean> {
  const resolver = new Resolver(DNSBL_QUERY);
  const timer = setTimeout(() => resolver.cancel(), DNSBL_TOTAL_MS);
  let answers: string[];
  try {
    answers = await dnsOrEmpty(() => resolver.resolve4(`${ip.split(".").reverse().join(".")}.${DNSBL}`), `DNSBL ${DNSBL} query`, "ours");
  } finally {
    clearTimeout(timer);
  }
  if (answers.length === 0) return false;
  if (answers.some(isListing)) return true;
  throw new UpstreamUnavailableError(`DNSBL ${DNSBL}`, `the list gave no usable answer (${answers[0]}).`, { code: answers[0] });
}

registerCapability("email-deliverability-check", async (input: CapabilityInput) => {
  const raw = ((input.domain as string) ?? (input.task as string) ?? "").trim();
  if (!raw) throw inputRefusal("'domain' is required. Provide a domain to check email deliverability.", "domain", "Send 'domain' as a DNS hostname such as example.com.");

  const domain = requireHost(toBareHost(raw), "domain", raw);

  let score = 0;
  const issues: string[] = [];
  const recommendations: string[] = [];

  // 1. Check if domain resolves. No A record falls back to AAAA; having
  // neither is not fatal, since a domain may still receive email via MX.
  let ipAddresses: string[] = await dnsOrEmpty(() => dns.resolve4(domain), "DNS A query");
  const hasIpv4 = ipAddresses.length > 0;
  if (!hasIpv4) {
    ipAddresses = await dnsOrEmpty(() => dns.resolve6(domain), "DNS AAAA query");
    if (ipAddresses.length === 0) {
      issues.push("Domain has no A/AAAA records (may still receive email via MX)");
    }
  }

  // 2. MX records
  const mxRecords: Array<{ priority: number; exchange: string }> =
    (await dnsOrEmpty(() => dns.resolveMx(domain), "DNS MX query"))
      .sort((a, b) => a.priority - b.priority)
      .map((r) => ({ priority: r.priority, exchange: r.exchange }));

  if (mxRecords.length > 0) {
    score += 20;
  } else {
    issues.push("No MX records found");
    recommendations.push("Configure MX records pointing to your mail server.");
  }

  // 3. SPF record
  let spfRecord: string | null = null;
  let spfExists = false;
  let spfValid = false;
  let spfMechanism: string | null = null;
  {
    const txtRecords = await dnsOrEmpty(() => dns.resolveTxt(domain), "DNS TXT query");
    const spfEntry = txtRecords
      .map((r) => r.join(""))
      .find((r) => r.startsWith("v=spf1"));
    if (spfEntry) {
      spfExists = true;
      spfRecord = spfEntry;
      score += 15;

      // Check enforcement mechanism
      if (spfEntry.includes("-all")) {
        spfMechanism = "-all (hard fail)";
        spfValid = true;
        score += 5;
      } else if (spfEntry.includes("~all")) {
        spfMechanism = "~all (soft fail)";
        spfValid = true;
      } else if (spfEntry.includes("?all")) {
        spfMechanism = "?all (neutral)";
        recommendations.push("Strengthen SPF from ?all to ~all or -all.");
      } else if (spfEntry.includes("+all")) {
        spfMechanism = "+all (pass all — dangerous)";
        issues.push("SPF uses +all which allows any server to send email for this domain");
        recommendations.push("Change SPF from +all to -all or ~all immediately.");
      }
    }
  }

  if (!spfExists) {
    issues.push("No SPF record found");
    recommendations.push("Add a TXT record with v=spf1 specifying your authorized mail servers.");
  }

  // 4. DMARC record
  let dmarcExists = false;
  let dmarcRecord: string | null = null;
  let dmarcPolicy: string | null = null;
  {
    const dmarcTxt = await dnsOrEmpty(() => dns.resolveTxt(`_dmarc.${domain}`), "DNS DMARC TXT query");
    const dmarcEntry = dmarcTxt
      .map((r) => r.join(""))
      .find((r) => r.startsWith("v=DMARC1"));
    if (dmarcEntry) {
      dmarcExists = true;
      dmarcRecord = dmarcEntry;
      score += 15;

      // Extract policy
      const policyMatch = dmarcEntry.match(/;\s*p\s*=\s*(none|quarantine|reject)/i);
      if (policyMatch) {
        dmarcPolicy = policyMatch[1].toLowerCase();
        if (dmarcPolicy === "reject") {
          score += 10;
        } else if (dmarcPolicy === "quarantine") {
          score += 5;
          recommendations.push("Consider upgrading DMARC policy from quarantine to reject.");
        } else {
          // p=none
          issues.push("DMARC policy is set to 'none' (monitoring only)");
          recommendations.push("Upgrade DMARC policy from none to quarantine or reject after monitoring.");
        }
      }
    }
  }

  if (!dmarcExists) {
    issues.push("No DMARC record found");
    recommendations.push("Add a DMARC record at _dmarc." + domain + " with at minimum v=DMARC1; p=none; rua=mailto:dmarc@" + domain);
  }

  // 5. DKIM check (probe common selectors)
  let dkimDetected = false;
  let dkimSelectorFound: string | null = null;
  const dkimChecks = await Promise.allSettled(
    DKIM_SELECTORS.map(async (selector) => {
      const records = await dnsOrEmpty(() => dns.resolveTxt(`${selector}._domainkey.${domain}`), "DNS DKIM TXT query");
      const dkimEntry = records
        .map((r) => r.join(""))
        .find((r) => r.includes("v=DKIM1") || r.includes("k=rsa") || r.includes("p="));
      if (dkimEntry) return selector;
      return null;
    }),
  );

  for (const result of dkimChecks) {
    if (result.status === "fulfilled" && result.value) {
      dkimDetected = true;
      dkimSelectorFound = result.value;
      break;
    }
  }
  // A selector the resolver could not answer for might be the one that holds
  // the key, so "No DKIM record found" is only said when every probe answered.
  if (!dkimDetected) {
    const failed = dkimChecks.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
  }

  if (dkimDetected) {
    score += 15;
  } else {
    issues.push("No DKIM record found for common selectors");
    recommendations.push("Configure DKIM signing and publish a DKIM DNS record. Note: custom selectors may exist but were not detected.");
  }

  // 6. Blocklist check, keyed by reversed IPv4 octets, so only an IPv4 address
  // can be checked. SpamCop is the only list, and MX, SPF, DKIM and DMARC are
  // an answer without it, so its failure does not fail the call. It is never
  // read as clean either: `blacklisted` is null, no points are given, and the
  // issue says so. (The domain's own DNS answered by now; if it had not, a
  // lookup above would have thrown and the call would be unbilled.)
  let blacklisted: boolean | null = null;
  const blacklistResults: Array<{ name: string; listed: boolean | null; error?: string }> = [];

  if (hasIpv4) {
    try {
      blacklisted = await isListed(ipAddresses[0]);
      blacklistResults.push({ name: DNSBL, listed: blacklisted });
    } catch (err) {
      // Anything but an unanswered query is our own defect, not an outage.
      if (!(err instanceof UpstreamUnavailableError)) throw err;
      // Our own time limit cancels the query; to the reader that is a timeout.
      const code = err.code === "ECANCELLED" ? "ETIMEOUT" : err.code;
      blacklistResults.push({ name: DNSBL, listed: null, error: code ?? "query failed" });
      issues.push(`Blocklist check incomplete: SpamCop gave no usable answer, so the listing status is unknown and the score leaves out its ${BLOCKLIST_POINTS} points`);
      // The call succeeds, so no failure metric sees this. Without the line, a
      // lasting SpamCop refusal would lower every score unnoticed.
      log.warn({ label: "email-blocklist-unanswered", dnsbl: DNSBL, code }, "Blocklist gave no usable answer; reported as unknown");
    }
  } else if (ipAddresses.length > 0) {
    // Nothing was asked here or below. Unchecked is not clean: null, no points.
    issues.push("Blocklist check not performed: the domain resolves only to IPv6, and the checked list covers IPv4 only");
  } else {
    issues.push(`Blocklist check not performed: the domain has no address to check, so the score leaves out its ${BLOCKLIST_POINTS} points`);
  }

  if (blacklisted === false) {
    score += BLOCKLIST_POINTS;
  } else if (blacklisted) {
    issues.push("Domain IP is listed on the SpamCop blocklist");
    recommendations.push("Find and stop the source of the reported email. SpamCop removes an address automatically about 24 hours after the last report.");
  }

  // Cap score at 100
  score = Math.min(score, 100);

  // Grade
  let grade: string;
  if (score >= 90) grade = "A";
  else if (score >= 70) grade = "B";
  else if (score >= 50) grade = "C";
  else if (score >= 30) grade = "D";
  else grade = "F";

  return {
    output: {
      domain,
      score,
      grade,
      mx_records: mxRecords,
      spf: {
        exists: spfExists,
        record: spfRecord,
        valid: spfValid,
        mechanism: spfMechanism,
      },
      dmarc: {
        exists: dmarcExists,
        record: dmarcRecord,
        policy: dmarcPolicy,
      },
      dkim: {
        detected: dkimDetected,
        selector_found: dkimSelectorFound,
      },
      blacklisted,
      blacklists_checked: blacklistResults,
      issues,
      recommendations,
    },
    provenance: { source: "dns-analysis", fetched_at: new Date().toISOString() },
  };
});
