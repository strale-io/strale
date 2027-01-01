import { registerCapability, type CapabilityInput } from "./index.js";
import * as dns from "node:dns/promises";
import { inputRefusal } from "../lib/capability-refusal.js";
import { dnsFailure } from "./lib/bounded-dns.js";
import { fetchUnavailable, httpUnavailable, UpstreamUnavailableError } from "../lib/upstream-result.js";
import { safeFetch } from "../lib/safe-fetch.js";
import { getRdapBase, lookupRdapDomain } from "../lib/rdap/domain.js";

// A wrong "available" is the worst answer this tool can give: a founder may
// act on it. So a domain is "available" only when NXDOMAIN is confirmed as
// unregistered by the registry's RDAP service; a
// domain or handle whose check could not answer reads null rather than
// "available" or "taken" and is named in unavailable_sources; and when no
// domain lookup answered at all the call fails (2026-11-06
// swallowed-upstream-failures audit, row 24; PR #1015 review).

registerCapability("startup-domain-check", async (input: CapabilityInput) => {
  const keyword = ((input.company_name as string) ?? (input.keyword as string) ?? (input.task as string) ?? "").trim();
  if (!keyword) throw new Error("'company_name' or 'keyword' is required.");

  const slug = keyword.toLowerCase().replace(/[^a-z0-9]/g, "");
  // Without a letter or digit there is no domain to ask about (".com"); past
  // 63 characters the name cannot be a DNS label at all.
  if (!slug || slug.length > 63) {
    throw inputRefusal(
      "'company_name' must contain between 1 and 63 letters (a-z) or digits once spaces and punctuation are removed.",
      "company_name",
      "Send 'company_name' in Latin letters or digits, at most 63 of them.",
    );
  }

  // Check domain availability via DNS. One extension whose resolver did not
  // answer reads null and is named in unavailable_sources, like a handle;
  // the call fails only when no extension could be checked (PR #1015 review).
  const extensions = [".com", ".io", ".ai", ".co", ".dev"];
  const unavailableSources: string[] = [];
  const lookups = await Promise.allSettled(extensions.map((ext) => isDomainAvailable(`${slug}${ext}`, ext)));
  const failedLookups = lookups.filter((l): l is PromiseRejectedResult => l.status === "rejected");
  if (failedLookups.length === lookups.length) throw failedLookups[0].reason;
  const domainChecks = await Promise.all(
    extensions.map(async (ext, i) => {
      const domain = `${slug}${ext}`;
      const lookup = lookups[i];
      if (lookup.status === "rejected") {
        if (!(lookup.reason instanceof UpstreamUnavailableError)) throw lookup.reason;
        unavailableSources.push(lookup.reason instanceof RdapUnavailableError ? `RDAP for ${domain}` : `DNS for ${domain}`);
        return { domain, extension: ext, available: null as boolean | null, current_owner: null as string | null };
      }
      const { available, registeredWithoutDns } = lookup.value;
      let currentOwner: string | null = null;
      if (registeredWithoutDns) {
        currentOwner = "Registered (no DNS)";
      } else if (!available) {
        // Try to detect what's there
        try {
          // safeFetch checks the address of every redirect hop; a raw
          // redirect:"follow" would let a registered domain bounce the probe
          // to an internal address (executor safety audit, 2026-12-21).
          const res = await safeFetch(`https://${domain}`, {
            method: "HEAD", purpose: "availability_probe", signal: AbortSignal.timeout(5000),
          });
          await res.body?.cancel();
          currentOwner = res.url !== `https://${domain}` && res.url !== `https://${domain}/`
            ? `Redirects to ${res.url}` : `Active website (HTTP ${res.status})`;
        } catch {
          // degraded-ok: current_owner only describes a domain DNS already showed is registered; a website that does not answer is reported as exactly that, never as a verdict on availability.
          currentOwner = "Domain registered but no active website";
        }
      }
      return { domain, extension: ext, available, current_owner: currentOwner };
    }),
  );

  // Check social handles and package names. The former x.com handle probe is
  // GONE (P2 review M-7): probing x.com for handle existence is exactly the
  // DEC-20260420-H case that put x.com/twitter.com on the ToS blocklist, and
  // this capability was the last raw-fetch caller bypassing the fetch-layer
  // gate. The X handle is reported as unchecked, honestly.
  const handleLegs: Array<[label: string, url: string]> = [
    [GITHUB, `https://github.com/${slug}`],
    [NPM, `https://registry.npmjs.org/${slug}`],
    [PYPI, `https://pypi.org/pypi/${slug}/json`],
  ];
  const settled = await Promise.allSettled(handleLegs.map(([label, url]) => checkUrl(url, label)));
  const [githubAvail, npmAvail, pypiAvail] = settled.map((result, i) => {
    if (result.status === "fulfilled") return result.value;
    if (!(result.reason instanceof UpstreamUnavailableError)) throw result.reason;
    unavailableSources.push(handleLegs[i][0]);
    return null;
  });
  const unchecked = (label: string, available: boolean | null) =>
    available === null ? { note: `Not checked: ${label} did not answer. Verify the name manually.` } : {};

  const socialChecks = [
    {
      platform: "Twitter/X",
      handle: `@${slug}`,
      available: null as boolean | null,
      note: "Not checked — X's Terms of Service prohibit automated access. Verify the handle manually at x.com.",
    },
    { platform: "GitHub", handle: slug, available: githubAvail, ...unchecked(GITHUB, githubAvail) },
    { platform: "npm", package: slug, available: npmAvail, ...unchecked(NPM, npmAvail) },
    { platform: "PyPI", package: slug, available: pypiAvail, ...unchecked(PYPI, pypiAvail) },
  ];

  const available = [
    ...domainChecks.filter((d) => d.available === true).map((d) => ({ type: "domain", name: d.domain })),
    ...socialChecks.filter((s) => s.available === true).map((s) => ({ type: s.platform.toLowerCase(), name: s.handle ?? s.package })),
  ];

  // Only a check that answered "taken" is listed here: an unchecked domain or
  // handle (available: null) is neither available nor taken.
  const taken = [
    ...domainChecks.filter((d) => d.available === false).map((d) => ({ type: "domain", name: d.domain, details: d.current_owner })),
    ...socialChecks.filter((s) => s.available === false).map((s) => ({ type: s.platform.toLowerCase(), name: (s as Record<string, unknown>).handle ?? (s as Record<string, unknown>).package, details: "taken" })),
  ];

  return {
    output: {
      keyword: slug,
      domains: domainChecks,
      social: socialChecks,
      available_count: available.length,
      taken_count: taken.length,
      available,
      taken,
      best_available_domain: domainChecks.find((d) => d.available === true)?.domain ?? null,
      ...(unavailableSources.length > 0 ? { unavailable_sources: unavailableSources } : {}),
    },
    provenance: { source: "dns-rdap-http", fetched_at: new Date().toISOString() },
  };
});

const GITHUB = "GitHub";
const NPM = "npm registry";
const PYPI = "PyPI";

/**
 * NXDOMAIN counts as available only when RDAP answers `not_found`. RDAP
 * `found` or `no_registration_event` means registered, with no DNS. A missing
 * RDAP base or a failed lookup throws `RdapUnavailableError`, and the caller
 * reports that domain as `null`.
 *
 * The error names the extension, never the caller's name: the breaker reads
 * the message, so a name like "studio403" would file a resolver outage as
 * auth_expired (PR #1015 delta review). Which domain failed is reported in
 * unavailable_sources when other lookups answered, and the caller knows its
 * own name when none did.
 */
interface DomainAvailability { available: boolean; registeredWithoutDns: boolean }

class RdapUnavailableError extends UpstreamUnavailableError {}

async function isDomainAvailable(domain: string, ext: string): Promise<DomainAvailability> {
  const [lookup] = await Promise.allSettled([dns.resolve4(domain)]);
  if (lookup.status === "fulfilled") return { available: false, registeredWithoutDns: false }; // Has DNS records = taken
  const code = (lookup.reason as NodeJS.ErrnoException | null)?.code;
  if (code === "ENOTFOUND") {
    try {
      const base = await getRdapBase(ext.slice(1));
      if (!base) throw new Error(`no RDAP base for ${ext}`);
      const result = await lookupRdapDomain(base, domain);
      return result.status === "not_found"
        ? { available: true, registeredWithoutDns: false }
        : { available: false, registeredWithoutDns: true };
    } catch (error) {
      throw new RdapUnavailableError(`RDAP for the ${ext} name`, "did not answer; availability is unchecked.", { cause: error });
    }
  }
  if (code === "ENODATA") return { available: false, registeredWithoutDns: false };
  throw await dnsFailure(lookup.reason, `DNS A-record query for the ${ext} name`);
}

/**
 * True when the platform answers 404 (no such name), false when it answers
 * with a page. A 429, 5xx, other status, timeout or network error is not an
 * answer and throws UpstreamUnavailableError.
 */
async function checkUrl(url: string, label: string): Promise<boolean> {
  let res: Response;
  try {
    res = await safeFetch(url, {
      method: "HEAD", purpose: "availability_probe", signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    throw fetchUnavailable(label, err);
  }
  await res.body?.cancel();
  if (res.status === 404) return true;
  if (res.ok) return false;
  throw httpUnavailable(label, res.status);
}
