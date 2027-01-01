/**
 * The first call the sign-up answers give: a free tool, with inputs that work,
 * ready to send.
 *
 * Only a tool the platform serves now is named (getFreeTierSlugs), so a tool
 * that is paused is never the first thing a new customer is told to run.
 */
import type { getDb } from "../db/index.js";
import { getFreeTierSlugs } from "./free-tier.js";
import { logError } from "./log.js";

const DO_URL = "https://api.strale.io/v1/do";

/**
 * Best first. The first two need no network, so only Strale itself can make
 * them fail. The first is also the one the website and the docs use.
 */
export const FIRST_CALL_EXAMPLES = [
  { slug: "iban-validate", description: "Validate a German IBAN", inputs: { iban: "DE89370400440532013000" } },
  { slug: "json-repair", description: "Repair broken JSON", inputs: { json: '{"name": "Ada",}' } },
  { slug: "dns-lookup", description: "Look up a domain's DNS records", inputs: { domain: "example.com" } },
];

export interface FirstCall {
  description: string;
  method: "POST";
  url: string;
  headers: Record<string, string>;
  body: { capability_slug: string; inputs: Record<string, unknown>; max_price_cents: number };
  curl: string;
}

/** Without a key: the keyless call that opens POST /v1/signup. Null when none of the examples is on offer. */
export function firstCallFor(freeSlugs: readonly string[], apiKey?: string): FirstCall | null {
  const example = FIRST_CALL_EXAMPLES.find((e) => freeSlugs.includes(e.slug));
  if (!example) return null;
  // One cent is below every free tool's price, so this call is free or refused, never charged.
  const body = { capability_slug: example.slug, inputs: example.inputs, max_price_cents: 1 };
  const headers = { ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}), "Content-Type": "application/json" };
  const headerFlags = Object.entries(headers).map(([name, value]) => ` -H "${name}: ${value}"`).join("");
  return {
    description: `${example.description} (free, no credits used)`,
    method: "POST",
    url: DO_URL,
    headers,
    body,
    curl: `curl -X POST ${DO_URL}${headerFlags} -d '${JSON.stringify(body)}'`,
  };
}

/** Never throws: the account exists by now, and its key is shown only in this answer. */
export async function getFirstCall(db: ReturnType<typeof getDb>, apiKey: string): Promise<FirstCall | null> {
  try {
    return firstCallFor(await getFreeTierSlugs(db), apiKey);
  } catch (err) {
    logError("first-call-unavailable", err);
    return null;
  }
}
