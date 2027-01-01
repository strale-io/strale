// One word from this fixed list for the site, kind of site or link that led to the sign-up page. Read from this page's
// own referrer and address when the form is sent: no cookie, no storage, no change to any link, never a URL.
import { campaignFromUrl } from "./campaign.ts";

const SITES: Record<string, string[]> = {
  "search-engine": ["bing.com", "duckduckgo.com", "ecosia.org", "kagi.com", "startpage.com", "qwant.com", "search.brave.com", "search.yahoo.com"],
  x: ["x.com", "twitter.com", "t.co"], linkedin: ["linkedin.com", "lnkd.in"], reddit: ["reddit.com"],
  "hacker-news": ["news.ycombinator.com"], youtube: ["youtube.com", "youtu.be"],
  "chatgpt-referral": ["chatgpt.com", "openai.com"], "claude-referral": ["claude.ai"], "claude-dir": ["claude.com"], perplexity: ["perplexity.ai"],
  github: ["github.com"], npm: ["npmjs.com"], "pypi-readme": ["pypi.org"], "mcp-registry": ["registry.modelcontextprotocol.io"],
  smithery: ["smithery.ai"], glama: ["glama.ai"], context7: ["context7.com"], pulsemcp: ["pulsemcp.com"], mcpso: ["mcp.so"],
  n8n: ["n8n.io"], zapier: ["zapier.com"],
};
/** The `src` or `utm_source` words on links we publish. A word for a kind of site is not one: only the referrer can say that. */
const LINKS = ["a2a-card", "claude-dir", "clay-template", "cursor", "free-tier-limit", "gh-readme", "llms-txt", "mcp-card", "mcp-registry", "npm-ai-sdk", "npm-readme", "pypi-readme", "skill", "smithery"];

const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** The referring site first, then our own link. Nothing when neither says, and never an error: signing up comes first. */
export function signupSource(href: string, referrer: string): { src?: string } {
  try {
    const url = new URL(href);
    const host = referrer ? new URL(referrer).hostname : "";
    const outside = host !== "" && !["strale.io", "strale.dev", url.hostname].some((own) => within(host, own));
    if (outside && /^(www\.)?google\.(com|[a-z]{2}|com?\.[a-z]{2})$/.test(host)) return { src: "search-engine" };
    const site = outside && Object.keys(SITES).find((word) => SITES[word]!.some((domain) => within(host, domain)));
    if (site) return { src: site };
    const tags = ["src", "utm_source"].map((name) => url.searchParams.get(name) ?? "");
    const link = campaignFromUrl(href).utm_source ?? tags.find((tag) => LINKS.includes(tag));
    if (link) return { src: link };
    return outside ? { src: "other-site" } : {};
  } catch { return {}; }
}
