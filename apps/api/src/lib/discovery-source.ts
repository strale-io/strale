/**
 * Working out where a caller came from.
 *
 * The problem this solves, measured 2026-08-15: of 2,196 recorded discovery
 * hits, exactly **one** carried a source tag. Attribution depended entirely on
 * a `?src=` query parameter that only we can add — so it worked for links we
 * hand-submit and for nothing else. If our second paying customer arrived
 * tomorrow, we could not say how they found us, which makes every channel
 * decision a guess and makes any future marketing spend unmeasurable.
 *
 * The fix is to derive the source from what callers actually send, in
 * descending order of reliability:
 *
 *   1. an explicit `?src=` tag (we put it there; trust it completely)
 *   2. the `Referer` header (the directory's own page linked to us)
 *   3. a recognised crawler user agent (the directory's indexer fetched us)
 *   4. otherwise `null` — genuinely unknown, and recorded as such
 *
 * Deliberately NOT included: any attempt to fingerprint an individual caller.
 * The daily-rotating IP salt exists so we cannot build a cross-session profile,
 * and source attribution does not need one. This module answers "which venue"
 * and never "which person".
 */

/**
 * Known venues, matched against user agent then referer host. Keys are the
 * canonical source tag written to `discovery_hits.src_tag`. In a user agent a
 * needle is a substring; for a host see `venueOfHost`.
 *
 * Adding a venue here is how a new directory becomes measurable. Keep the
 * needles specific — a loose match silently reattributes traffic, which is
 * worse than leaving it unknown.
 */
const VENUE_SIGNATURES: Record<string, string[]> = {
  "mcp-registry": ["registry.modelcontextprotocol.io"],
  context7: ["context7"],
  pulsemcp: ["pulsemcp"],
  mcpso: ["mcp.so"],
  mcpmarket: ["mcpmarket"],
  "docker-mcp": ["hub.docker.com"],
  cline: ["cline.bot"],
  "claude-dir": ["claude.com"],
  agentcash: ["agentcash"],
  "402-index": ["402index", "402.index"],
  "pypi-readme": ["pypi.org"],
  "ai-sdk-registry": ["ai-sdk.dev"],
  zapier: ["zapier"],
  n8n: ["n8n"],
  pipedream: ["pipedream"],
  activepieces: ["activepieces"],
  "clay-template": ["clay.com"],
  sheets: ["docs.google.com"],
  "bench-datacircle": ["datacircle"],
  smithery: ["smithery"],
  glama: ["glama"],
  "agent-tools-cloud": ["agent-tools.cloud"],
  "x402-observatory": ["x402-observatory"],
  "aisec-registry": ["aisec-registry"],
  x402scan: ["x402scan"],
  "mcp-scoring": ["mcpscoringengine"],
  glimind: ["glimind"],
  mcpbeat: ["mcpbeat"],
  yellowmcp: ["yellowmcp"],
  "reliability-bureau": ["reliability-bureau"],
  bazaar: ["cdp.coinbase", "coinbase"],
  github: ["github.com"],
  npm: ["npmjs.com", "npmjs.org"],
  "chatgpt-referral": ["chatgpt.com", "openai.com"],
  "claude-referral": ["claude.ai", "anthropic.com"],
  perplexity: ["perplexity.ai"],
};

/** Venue plus how confident we are, so a consumer can weight the evidence. */
export interface DiscoverySource {
  tag: string;
  /** `tagged` = we put it there; `referer` = their page linked us; `agent` = their crawler. */
  basis: "tagged" | "referer" | "agent";
}

function matchVenue(haystack: string): string | null {
  const h = haystack.toLowerCase();
  for (const [tag, needles] of Object.entries(VENUE_SIGNATURES)) {
    if (needles.some((n) => h.includes(n))) return tag;
  }
  return null;
}

/**
 * A whole domain or a subdomain of it: `gist.github.com` is GitHub,
 * `notgithub.com` and `github.com.example` are not. A needle without a dot is
 * the domain's name, whatever its ending: `smithery` is `smithery.ai`. Tools
 * people run on their own domain also count as any whole part of the host:
 * `n8n.acme.com` is n8n.
 */
const SELF_HOSTED = new Set(["n8n", "activepieces"]);
function venueOfHost(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const labels = host.split(".");
  const isNamed = (n: string) => (SELF_HOSTED.has(n) ? labels.includes(n) : labels.at(-2) === n);
  for (const [tag, needles] of Object.entries(VENUE_SIGNATURES)) {
    if (needles.some((n) => (n.includes(".") ? host === n || host.endsWith(`.${n}`) : isNamed(n)))) return tag;
  }
  return null;
}

/**
 * Resolve a source. Returns null when genuinely unknown — never a guess, and
 * never a catch-all bucket that would inflate one venue's apparent
 * contribution.
 */
export function resolveDiscoverySource(input: {
  src?: string | null;
  referer?: string | null;
  userAgent?: string | null;
}): DiscoverySource | null {
  // 1. Explicit tag. Ours, so trusted, but still bounded — a caller can put
  // anything in a query string and this value is stored.
  const explicit = input.src?.trim();
  if (explicit) return { tag: explicit.slice(0, 64), basis: "tagged" };

  // 2. Referer: the venue's own page sent them. Parse the host rather than
  // substring-matching the whole URL, so a path containing "github.com" in a
  // query parameter cannot masquerade as a GitHub referral.
  const ref = input.referer?.trim();
  if (ref) {
    try {
      const host = new URL(ref).hostname;
      const venue = venueOfHost(host);
      if (venue) return { tag: venue, basis: "referer" };
      // Unrecognised but real referrer: keep the host. It is the single most
      // useful field for discovering venues we do not yet know about.
      return { tag: `ref:${host.slice(0, 58)}`, basis: "referer" };
    } catch {
      // Malformed Referer — ignore rather than store junk.
    }
  }

  // 3. The venue's crawler identified itself.
  const ua = input.userAgent?.trim();
  if (ua) {
    const venue = matchVenue(ua);
    if (venue) return { tag: venue, basis: "agent" };
  }

  return null;
}

/** Exposed for the directory map in docs/company/DISTRIBUTION-FINDINGS.md. */
export const KNOWN_VENUES = Object.keys(VENUE_SIGNATURES);

/**
 * `src` labels we put on links ourselves, the connector's own, and words for
 * the kind of site a sign-up came from. With KNOWN_VENUES, these are the only source names a report
 * may print: a `src` value is written by the caller, so any other text could
 * hold anything and is reported as "other tag". A new tagged link belongs here.
 * The narrow MCP servers' tags (`mcp-<id>`) come from their own list.
 */
export const PUBLISHED_SOURCE_TAGS = [
  "a2a-card", "awesome-remote", "bazaar-submission", "claude-connector", "cli", "coinbase-directory", "cursor",
  "free-tier-limit", "gemini-cli", "gh-readme", "llms-txt", "mcp-card", "npm-ai-sdk", "npm-readme", "replit", "skill", "vscode",
  "search-engine", "x", "linkedin", "reddit", "hacker-news", "youtube", "other-site",
] as const;
