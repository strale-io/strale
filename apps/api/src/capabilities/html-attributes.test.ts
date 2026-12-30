/**
 * Web page attributes as a browser reads them (lib/html-tags.ts), checked
 * through each tool that reports on them.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dns = vi.hoisted(() => ({ resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock("dns/promises", () => ({ default: dns }));
const { fetchRenderedHtml, extractJsonWithLlm } = vi.hoisted(() => ({ fetchRenderedHtml: vi.fn(), extractJsonWithLlm: vi.fn() }));
vi.mock("./lib/browserless-extract.js", async (orig) => ({ ...(await orig<Record<string, unknown>>()), fetchRenderedHtml }));
vi.mock("./lib/llm-extract.js", () => ({ extractJsonWithLlm }));
vi.mock("../lib/anthropic-client.js", () => ({ createAnthropicClient: () => ({}) }));
vi.mock("./lib/tech-dns.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  lookupTechDns: async () => ({ a: [], mx: [], txt: [], ns: [], cname: [], status: {}, overall: "ok", failures: [] }),
}));

import { getDirectExecutor } from "./index.js";
import { withAcquisitionMethod } from "../lib/data-access.js";
import { __resetRobotsCacheForTests } from "../lib/robots-txt.js";
import "./accessibility-audit.js";
import "./company-tech-stack.js";
import "./domain-contact-extract.js";
import "./link-extract.js";
import "./meta-extract.js";
import "./og-image-check.js";
import "./privacy-policy-analyze.js";
import "./seo-audit.js";
import "./terms-of-service-extract.js";

/** The page every fetch and render answers with, unless a test serves by address. */
let serve: (url: string) => string | null;
const page = (html: string) => { serve = () => html; };

beforeEach(() => {
  __resetRobotsCacheForTests();
  process.env.ANTHROPIC_API_KEY = "test-key";
  dns.resolve4.mockResolvedValue(["93.184.216.34"]);
  dns.resolve6.mockResolvedValue([]);
  extractJsonWithLlm.mockReset().mockResolvedValue({});
  fetchRenderedHtml.mockReset().mockImplementation(async (url: string) => {
    const html = serve(url);
    if (html === null) throw new Error("not found");
    return html;
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) =>
    String(url).endsWith("robots.txt")
      ? new Response("User-agent: *\nAllow: /")
      : new Response(serve(String(url)) ?? "", { status: 200, headers: { "content-type": "text/html" } })));
});

async function run(slug: string, input: Record<string, unknown> = { url: "https://site.test/" }) {
  const result = await withAcquisitionMethod("customer_directed_fetch", () => getDirectExecutor(slug)!(input));
  return result.output as Record<string, any>;
}

describe("og-image-check", () => {
  it("keeps the other quote inside a value, reads unquoted values and decodes entities", async () => {
    page(`<!-- <meta property="og:title" content="Old"> -->
      <meta property="og:title" content="Bob's Shop">
      <META CONTENT='The "best" &amp; only &#x27;shop&#x27;' PROPERTY=og:description>
      <meta name=twitter:card content=summary>`);
    const out = await run("og-image-check");
    expect(out.og.title).toBe("Bob's Shop");
    expect(out.og.description).toBe(`The "best" & only 'shop'`);
    expect(out.twitter_card.type).toBe("summary");
  });
});

describe("link-extract", () => {
  it("keeps links with a fragment, and leaves out links that stay inside the page", async () => {
    page(`<a href="#top">top</a><a href="/a#x">x</a><a href="/a#y">y</a><a href=/b rel=nofollow>Bob's</a>
      <a title='say "hi" > now' href="/c?q=1&amp;r=2"><b>C</b></a>
      <!-- <a href="/old">old</a> --><script>document.write('<a href="/js">js</a>')</script>`);
    const out = await run("link-extract");
    expect(out.links.map((l: any) => [l.url, l.anchor_text, l.rel_attributes])).toEqual([
      ["https://site.test/a#x", "x", []],
      ["https://site.test/a#y", "y", []],
      ["https://site.test/b", "Bob's", ["nofollow"]],
      ["https://site.test/c?q=1&r=2", "C", []],
    ]);
  });
});

const IMAGES = `<img src=a.png alt=""><img src=b.png alt><img src="c.png" ALT='Bob&#39;s'><img src=d.png data-alt="x">`;

describe("accessibility-audit", () => {
  it("asks only for a missing alt", async () => {
    page(`<html lang=en><meta name=viewport content=x><main><h1>T</h1>${IMAGES}</main></html>`);
    const out = await run("accessibility-audit");
    expect(out.violations.map((v: any) => v.element)).toEqual(["1 <img> tags"]);
    expect(out.passes).toContain("Page language is declared");
  });

  it("reads unquoted labels, roles and the viewport", async () => {
    page(`<html lang=en><meta name=viewport content=x><div role=main><h1>T</h1><label for=n>N</label><input id=n type=text>
      <input type=hidden><!-- <img src=x> --></div></html>`);
    const out = await run("accessibility-audit");
    expect(out.violations).toEqual([]);
    expect(out.passes).toEqual(expect.arrayContaining(["All form inputs have associated labels", "1 ARIA landmark roles found", "Viewport meta tag present"]));
  });
});

describe("seo-audit", () => {
  it("reads the head, images and links as a browser does", async () => {
    page(`<head><title>T</title><meta content="Bob's shop" name=description>
      <link href=https://site.test/ rel=canonical><meta property=og:title content=A><meta property=og:image content=/i.png>
      <meta content="Bob's" property="og:description"></head><h1 class=a>H</h1>${IMAGES}
      <a href="#x">in</a><a href=/a#x>a</a><a href='https://other.test/'>o</a>`);
    const { checks } = await run("seo-audit");
    expect(checks.meta_description.value).toBe("Bob's shop");
    expect(checks.images).toEqual({ total: 4, with_alt: 3, without_alt: 1 });
    expect(checks.canonical).toEqual({ present: true, url: "https://site.test/" });
    expect(checks.open_graph.complete).toBe(true);
    expect(checks.links).toMatchObject({ internal: 1, external: 1 });
    expect(checks.h1.values).toEqual(["H"]);
  });
});

describe("company-tech-stack", () => {
  it("reads unquoted addresses and leaves commented-out tags", async () => {
    page(`<meta content="Bob's CMS 2" name=generator><script src=/js/app.js></script>
      <link rel=stylesheet href=/a.css?v=1><!-- <script src="/js/old.js"></script> -->`);
    await run("company-tech-stack", { domain: "site.test" });
    const prompt = extractJsonWithLlm.mock.calls[0]![0].prompt as string;
    const sample = prompt.slice(prompt.indexOf("Script/link sources"), prompt.indexOf("HTML excerpt"));
    expect(sample.trim().split("\n").slice(1)).toEqual(["/js/app.js", "/a.css?v=1", "generator: Bob's CMS 2"]);
  });
});

describe("company-tech-stack: deferred addresses", () => {
  it("keeps data-src and data-href, and prefers the plain attribute", async () => {
    page(`<script data-src="https://widget.ai.test/w.js"></script><script data-src=/lazy.js src=/real.js></script>
      <link rel=stylesheet data-href=/d.css>`);
    await run("company-tech-stack", { domain: "site.test" });
    const prompt = extractJsonWithLlm.mock.calls[0]![0].prompt as string;
    const sample = prompt.slice(prompt.indexOf("Script/link sources"), prompt.indexOf("HTML excerpt"));
    expect(sample.trim().split("\n").slice(1)).toEqual(["https://widget.ai.test/w.js", "/real.js", "/d.css"]);
  });
});

describe.each([
  ["terms-of-service-extract", "terms"],
  ["privacy-policy-analyze", "privacy"],
])("%s: which link it follows", (slug, word) => {
  const long = `<p>${"clause ".repeat(100)}</p>`;
  const site = (home: string) => { serve = (url) => (url === "https://site.test/" ? home : long); };
  const source = async () => (await run(slug)).source_url as string;

  it("follows an unquoted link", async () => {
    site(`<a href=/about/${word}>x</a>`);
    expect(await source()).toBe(`https://site.test/about/${word}`);
  });

  it("takes the site's own page over a third party's notice", async () => {
    site(`<a href="https://policies.google.com/${word}">${word}</a><a href="https://www.site.test/our-${word}">ours</a>`);
    expect(await source()).toBe(`https://www.site.test/our-${word}`);
  });

  it("does not take a third party's notice for the site's own", async () => {
    site(`<a href="https://policies.google.com/${word}">${word}</a>`);
    expect(await source()).toBe(`https://site.test/${word}`);
  });

  it("takes a policy hosted elsewhere when the site has none of its own", async () => {
    site(`<a href="https://docs.host.test/site/${word}">${word}</a>`);
    expect(await source()).toBe(`https://docs.host.test/site/${word}`);
  });
});

describe("terms-of-service-extract", () => {
  it("is not led to photos, custos or /protos/, and goes by the link's text", async () => {
    const long = `<p>${"clause ".repeat(100)}</p>`;
    serve = (url) => (url === "https://site.test/"
      ? `<a href=/photos>Photos</a><a href=/custos>Custos</a><a href=/protos/a>a</a><a href="/p/17">Terms of <b>use</b></a>`
      : long);
    expect((await run("terms-of-service-extract")).source_url).toBe("https://site.test/p/17");
  });
});

describe("a site whose own domain carries the word", () => {
  const long = `<p>${"clause ".repeat(100)}</p>`;
  it.each([
    ["privacy-policy-analyze", "privacy.test", "/legal/privacy-policy"],
    ["terms-of-service-extract", "terms.test", "/legal/terms"],
  ])("%s on %s reads the policy, not the first link", async (slug, host, path) => {
    const home = `https://${host}/`;
    serve = (url) => (url === home ? `<a href="/">Home</a><a href="/pricing">p</a><a href="${path}">x</a>` : long);
    expect((await run(slug, { url: home })).source_url).toBe(`https://${host}${path}`);
  });
});

describe("terms-of-service-extract: links it must still follow", () => {
  const long = `<p>${"clause ".repeat(100)}</p>`;
  const follows = async (href: string, text: string) => {
    serve = (url) => (url === "https://site.test/" ? `<a href="${href}">${text}</a>` : long);
    return (await run("terms-of-service-extract")).source_url as string;
  };

  it.each([
    ["/index.php?page=terms", "Villkor"],
    ["https://terms.site.test/", "T&amp;C"],
    ["/termsconditions", "Conditions"],
    ["/generalterms.html", "Conditions of sale"],
  ])("%s", async (href, text) => {
    expect(await follows(href, text)).toBe(new URL(href, "https://site.test/").href);
  });

  it.each(["/mentions-legales", "/legalnotice"])("%s", async (href) => {
    expect(await follows(href, "x")).toBe(`https://site.test${href}`);
  });

  it.each(["/determstrings", "/midterms-results", "/photos"])("not %s", async (href) => {
    expect(await follows(href, "x")).toBe("https://site.test/terms");
  });
});

describe("terms-of-service-extract: the address before the link's text", () => {
  const long = `<p>${"clause ".repeat(100)}</p>`;
  const follows = async (home: string) => {
    serve = (url) => (url === "https://site.test/" ? home : long);
    return (await run("terms-of-service-extract")).source_url as string;
  };
  const OTHERS = [
    ["/blog/db", "We compare three in terms of speed and price"],
    ["/solutions/law-firms", "For legal teams"],
    ["/customers/acme", "How Acme's legal department saves 10 hours a week"],
    ["/loans", "Flexible loan terms from 3.9%"],
  ];

  it.each(OTHERS)("takes the footer's link over %s", async (href, text) => {
    expect(await follows(`<a href=${href}>${text}</a><footer><a href=/terms-of-service>Terms</a></footer>`))
      .toBe("https://site.test/terms-of-service");
  });

  it("does not go by a long link text when no address matches", async () => {
    expect(await follows(`<a href=/customers/acme>${OTHERS[2]![1]}</a>`)).toBe("https://site.test/terms");
  });

  it.each([["For legal teams", "https://site.test/terms"], ["Legal", "https://site.test/p/17"], ["Legal notice", "https://site.test/p/17"]])(
    "with the link text %j alone reads %s",
    async (text, expected) => {
      expect(await follows(`<a href=/p/17>${text}</a>`)).toBe(expected);
    },
  );

  it("takes the site's own link, found by text, over a partner's address", async () => {
    expect(await follows(`<a href=https://partner.example/terms>Partner</a><a href=/p/17>Terms</a>`))
      .toBe("https://site.test/p/17");
  });
});

describe("privacy-policy-analyze: page order", () => {
  it.each([
    ["/privacy-notice", "/careers/candidate-privacy-policy"],
    ["/privacy-statement", "/applicant-privacy-policy"],
    ["/datenschutzerklaerung", "/karriere/datenschutz"],
    ["/privacy-notice", "/blog/new-privacy-policy-rules"],
  ])("takes %s over the later %s", async (policy, later) => {
    serve = (url) => (url === "https://group.test/" ? `<a href=${policy}>x</a><a href=${later}>x</a>` : `<p>${"clause ".repeat(100)}</p>`);
    expect((await run("privacy-policy-analyze", { url: "https://group.test/" })).source_url).toBe(`https://group.test${policy}`);
  });
});

describe("domain-contact-extract", () => {
  it("reads unquoted tel links, microdata and the contact link", async () => {
    serve = (url) => (url === "https://site.test/"
      ? `<a href=/contact>Say hi</a><!-- <a href="tel:+46700000000">old</a> -->`
      : `<a href=tel:+46812345678>Call</a><span itemprop=streetAddress>Main 1</span><meta itemprop=addressLocality content="Bob's Town">`);
    const out = await run("domain-contact-extract", { domain: "site.test" });
    expect(out.contact_page_url).toBe("https://site.test/contact");
    expect(out.phones).toEqual(["+46812345678"]);
    expect(out.postal_address).toBe("Main 1, Bob's Town");
  });
});

describe("meta-extract", () => {
  it("ends a value at its own quote and reads unquoted values", async () => {
    page(`<html lang=sv><head><meta name="description" content="Petter's shop"><meta property=og:title content=Petter>
      <meta content='The "best"' property="og:description"><link rel=canonical href=https://site.test/a?b=c>
      <link rel=alternate type=application/rss+xml href=/feed title=News></head>`);
    const out = await run("meta-extract");
    expect(out.description).toBe("Petter's shop");
    expect(out.og).toMatchObject({ title: "Petter", description: 'The "best"' });
    expect(out.language).toBe("sv");
    expect(out.canonical_url).toBe("https://site.test/a?b=c");
    expect(out.feeds).toEqual([{ type: "rss", url: "https://site.test/feed", title: "News" }]);
  });
});

describe("a page with more elements than can be read", () => {
  it("is refused, not answered from part of it", async () => {
    page("<br>".repeat(500_001));
    await expect(run("link-extract")).rejects.toThrow("more than 500,000 elements");
  });
});

describe("markup that used to be read in quadratic time", () => {
  it.each(["<a href=x>", "<h1>", '<meta content="', "<img "])("%s repeated over 1 MiB is read quickly", async (piece) => {
    page(piece.repeat(Math.ceil((1024 * 1024) / piece.length)));
    const started = performance.now();
    for (const slug of ["link-extract", "accessibility-audit", "seo-audit", "og-image-check"]) await run(slug);
    expect(performance.now() - started).toBeLessThan(15_000);
  });
});
