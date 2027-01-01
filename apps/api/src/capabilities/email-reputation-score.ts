import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import dns from "node:dns/promises";
import { DISPOSABLE_DOMAINS } from "../lib/disposable-domains.js";
import { dnsOrEmpty, dnsFailure } from "./lib/bounded-dns.js";
import { isDnsNegative } from "../lib/upstream-result.js";

// Known disposable services that the shared community list does not have.
const ALSO_DISPOSABLE = [
  "33mail.com", "burnermail.io", "guerrilla.ml", "nomail.xl.cx", "ownmail.net", "putthisinyouremail.com",
  "spamgourmet.com", "tempmail.com", "throwaway.email", "veryreallyme.com",
];

/** Disposable services also hand out addresses on their subdomains. */
function isDisposable(domain: string): boolean {
  const labels = domain.split(".");
  return labels.some((_, i) => {
    const parent = labels.slice(i).join(".");
    return DISPOSABLE_DOMAINS.has(parent) || ALSO_DISPOSABLE.includes(parent);
  });
}

// Large mailbox providers. All count the same: there is no source for ranking them.
const MAJOR_PROVIDERS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "yahoo.co.uk",
  "icloud.com", "me.com", "mac.com", "aol.com", "protonmail.com", "proton.me", "tutanota.com", "fastmail.com", "zoho.com",
]);

/**
 * Whether the domain takes mail. Without MX records mail goes to the domain's
 * own address (RFC 5321, section 5.1); a single MX "." means it takes none
 * (RFC 7505). A resolver that could not answer throws, unbilled.
 */
async function mailFactor(domain: string): Promise<{ factor: string; impact: number; detail: string }> {
  let mx: { exchange: string }[] = [];
  try {
    mx = await dns.resolveMx(domain);
  } catch (err) {
    // degraded-ok: NXDOMAIN and ENODATA are DNS answers and are named in the factor returned; no answer from the resolver throws, unbilled.
    if (!isDnsNegative(err)) throw await dnsFailure(err, "DNS MX query");
    if ((err as { code?: string }).code !== "ENODATA") {
      return { factor: "mx_lookup_failed", impact: -40, detail: "The domain does not exist in DNS, so it cannot receive email" };
    }
  }
  if (mx.length === 1 && (mx[0].exchange === "" || mx[0].exchange === ".")) {
    return { factor: "no_mx", impact: -40, detail: "The domain states that it accepts no email (null MX)" };
  }
  if (mx.length > 0) return { factor: "valid_mx", impact: 10, detail: `${mx.length} MX record(s) found` };

  const addresses = [
    ...(await dnsOrEmpty(() => dns.resolve4(domain), "DNS A query")),
    ...(await dnsOrEmpty(() => dns.resolve6(domain), "DNS AAAA query")),
  ];
  return addresses.length > 0
    ? { factor: "no_mx", impact: -10, detail: "No MX records. Mail would go to the domain's own address, which may not accept it" }
    : { factor: "no_mx", impact: -40, detail: "No MX records and no address, so the domain cannot receive email" };
}

const EMAIL_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

registerCapability("email-reputation-score", async (input: CapabilityInput) => {
  const email = ((input.email as string) ?? (input.task as string) ?? "").trim().toLowerCase();
  if (!email) throw inputRefusal("'email' is required.", "email", "Send 'email' as an email address such as person@example.com.");

  const emailValid = EMAIL_RE.test(email) && email.length <= 254;
  if (!emailValid) {
    return {
      output: {
        email,
        email_valid: false,
        reputation_score: 0,
        risk_level: "critical",
        domain: null,
        provider_type: null,
        factors: [{ factor: "invalid_format", impact: -100, detail: "Email format is invalid" }],
      },
      provenance: { source: "strale-email-reputation", fetched_at: new Date().toISOString() },
    };
  }

  const domain = email.split("@")[1];
  const localPart = email.split("@")[0];
  const factors: Array<{ factor: string; impact: number; detail: string }> = [];

  const disposable = isDisposable(domain);
  const major = MAJOR_PROVIDERS.has(domain);
  if (disposable) {
    factors.push({ factor: "disposable_domain", impact: -40, detail: `${domain} is a known disposable email provider` });
  } else if (major) {
    factors.push({ factor: "reputable_provider", impact: 15, detail: `${domain} is a large email provider` });
  } else {
    factors.push({ factor: "custom_domain", impact: 5, detail: "Not a large or known disposable email provider" });
  }
  factors.push(await mailFactor(domain));

  // Check local part patterns
  if (/^\d+$/.test(localPart)) {
    factors.push({ factor: "numeric_local", impact: -5, detail: "Local part is entirely numeric" });
  }
  if (localPart.length > 30) {
    factors.push({ factor: "long_local", impact: -3, detail: "Unusually long local part" });
  }
  if (/^(test|spam|fake|temp|noreply|no-reply)(user|account|mail|email)?(?![a-z])/.test(localPart)) {
    factors.push({ factor: "suspicious_local", impact: -10, detail: "Local part suggests non-personal address" });
  }

  // The weights are Strale's own judgement: 50 to start with, plus each factor.
  const score = Math.max(0, Math.min(100, factors.reduce((sum, f) => sum + f.impact, 50)));

  let riskLevel: string;
  if (score >= 70) riskLevel = "low";
  else if (score >= 40) riskLevel = "medium";
  else if (score >= 20) riskLevel = "high";
  else riskLevel = "critical";

  return {
    output: {
      email,
      email_valid: true,
      reputation_score: score,
      risk_level: riskLevel,
      domain,
      provider_type: major ? "major_provider" : disposable ? "disposable" : "custom",
      factors,
    },
    provenance: { source: "strale-email-reputation", fetched_at: new Date().toISOString() },
  };
});
