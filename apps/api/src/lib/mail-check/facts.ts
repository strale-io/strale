/**
 * What a reply may say about Strale: only what we already publish, read fresh on
 * each run from the public facts and the website's own short description.
 */
import { readTextWithLimit } from "../resource-limits.js";
import { MailCheckError } from "./config.js";

const FACTS_URL = "https://api.strale.io/v1/platform/facts";
const ABOUT_URL = "https://strale.io/llms.txt";
const MAX_BYTES = 200_000;
/** Characters of the website's description that go into each AI call. */
const MAX_ABOUT_CHARS = 12_000;

async function read(url: string, doFetch: typeof fetch): Promise<string> {
  try {
    const res = await doFetch(url, { redirect: "error", signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "strale-mail-check" } });
    if (res.ok) return await readTextWithLimit(res, MAX_BYTES);
  } catch {
    // Falls through to the one code below.
  }
  throw new MailCheckError("public_facts_unavailable");
}

interface PlatformFacts {
  capability_counts?: { active_visible?: number; free_tier_slugs?: string[] };
  solution_count_active?: number;
  price_floor_cents?: number;
  countries?: { company_data_active_iso?: string[] };
  static?: { free_tier_monthly_limit?: number };
}

export async function publicFacts(doFetch: typeof fetch = fetch): Promise<string> {
  const [raw, about] = await Promise.all([read(FACTS_URL, doFetch), read(ABOUT_URL, doFetch)]);
  let facts: PlatformFacts;
  try {
    facts = JSON.parse(raw) as PlatformFacts;
  } catch {
    throw new MailCheckError("public_facts_unavailable");
  }
  const country = new Intl.DisplayNames(["en"], { type: "region" });
  const countries = (facts.countries?.company_data_active_iso ?? []).map((iso) => country.of(iso) ?? iso);
  const lines = [
    facts.capability_counts?.active_visible && `Tools on sale: ${facts.capability_counts.active_visible}.`,
    facts.solution_count_active && `Ready-made bundles of tools: ${facts.solution_count_active}.`,
    facts.price_floor_cents && `Prices start at €${(facts.price_floor_cents / 100).toFixed(2)} per call. Each tool's own price is on its page at https://strale.io/tools.`,
    facts.capability_counts?.free_tier_slugs?.length && `Free tools: ${facts.capability_counts.free_tier_slugs.join(", ")}.`,
    facts.static?.free_tier_monthly_limit && `Free calls to those tools: ${facts.static.free_tier_monthly_limit} a month.`,
    countries.length > 0 && `Company data from official registers works for ${countries.length} countries: ${countries.join(", ")}.`,
  ].filter(Boolean);
  return `${lines.join("\n")}\n\n${about.trim().slice(0, MAX_ABOUT_CHARS)}`;
}
