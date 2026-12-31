import { describe, expect, it } from "vitest";
import { parse, defaultTreeAdapter as tree, type DefaultTreeAdapterMap } from "parse5";
import { MAX_HREF_CHARS, readPageLinks } from "./page-links.js";

const hrefs = (html: string) => readPageLinks(html).links.map(l => l.href);

/** The same question asked of parse5's full parse: <a href> and <area href> in tree order. */
function parse5Links(html: string): string[] {
  const out: string[] = [];
  const walk = (node: DefaultTreeAdapterMap["parentNode"]) => {
    for (const child of node.childNodes) {
      if (!tree.isElementNode(child)) continue;
      if (child.tagName === "a" || child.tagName === "area") {
        const href = child.attrs.find(a => a.name === "href");
        if (href) out.push(href.value);
      }
      walk(child); // <template> keeps its contents in .content, so they are not walked
    }
  };
  walk(parse(html, { scriptingEnabled: false }));
  return out;
}

describe("reads the links a browser would", () => {
  it.each([
    ["quoted, single-quoted and unquoted", `<a href="/a">1</a><a href='/b'>2</a><a href=/c>3</a><A HREF = "/d" >4</A>`],
    ["character references", `<a href="/s?a=1&amp;b=2">x</a><a href="/s?a=1&b=2&copy=3">x</a><a href="&#x2F;hex&#47;dec">x</a>`],
    ["references without a semicolon, unknown, numeric or inside a query", `<a href="/&copy;&copy&copy=&copyx&copy;=&nosuch;&nosuch=&notin;&notit;&#65=&#x41g&#0;&#xD800;&#128;&#;&&amp&amp=1&AMP;lt;">x</a><a href='/"&quot;"&apos;'>x</a>`],
    ["other attributes around it, one holding a >", `<a title="a > b" data-href="/no" href="/yes" href="/second">x</a>`],
    ["a fragment inside the address", `<a href="/page#part">x</a>`],
    ["comments, also odd ones", `<!-- <a href="/no">x</a> --><a href="/1"></a><!--> <a href="/2"></a> --><!---><a href="/3"></a><!-- a --!><a href="/4"></a>`],
    ["script, style, title and textarea", `<title><a href="/no"></a></title><script>var s='<a href="/no">';</script><style><a href="/no"></style><textarea><a href="/no"></textarea><a href="/yes">x</a>`],
    ["template contents", `<template><a href="/{{slug}}">x</a><template><a href="/n"></a></template></template><a href="/yes">x</a>`],
    ["noscript", `<body><noscript><a href="/plain">x</a></noscript>`],
    ["a self-closed script inside svg", `<body><svg><script href="x"/><a href="/svg"><title>t</title></a></svg><a href="/after">x</a>`],
    ["an image map", `<map><area href="/map" alt="North"></map>`],
    ["an unclosed link", `<a href="/1">one <a href="/2">two`],
    ["a page cut inside a tag", `<a href="/1">x</a><a href="/2`],
    ["a bare < and an empty end tag", `1 < 2 </> </ x> <a href="/1">x</a>`],
    ["slashes and equals signs in odd places", `<a/href="/1"/>x</a><a =x href=/2/ >y</a><a href= >z</a>`],
  ])("%s", (_name, html) => {
    expect(hrefs(html)).toEqual(parse5Links(html));
  });

  it("agrees with parse5 on 3,000 pages made of random pieces", () => {
    const pieces = ["<a ", "href", "=", "\"", "'", "/x", ">", "</a>", "<", "/", " ", "<!--", "-->", "--!>", "<script>", "</script>", "<b>", "&amp;", "&copy", "&#x2f", ";", "alt", "<area href=/m>", "<title>", "</title>", "text", "<!x>", "</", "<a href=/y>"];
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    let compared = 0;
    for (let n = 0; n < 3000; n++) {
      const html = "<body>" + Array.from({ length: 14 }, () => pieces[Math.floor(random() * pieces.length)]).join("");
      // The one thing left out on purpose: a script that opens a comment and another script.
      if (/<script>[^]*<!--/.test(html)) continue;
      const wanted = parse5Links(html);
      expect(hrefs(html), html).toEqual(wanted);
      compared += wanted.length;
    }
    expect(compared).toBeGreaterThan(300);
  });
});

describe("anchor text and base", () => {
  it("keeps the visible text, without markup, decoded and on one line", () => {
    const { links } = readPageLinks(`<a href="/1">\n  Caf&eacute; <b>&amp;</b>\n bar</a><a href="/2"><img src="x"></a><area href="/3" alt="North">`);
    expect(links.map(l => l.text)).toEqual(["Café & bar", null, "North"]);
  });
  it("cuts long text to 200 characters", () => {
    expect(readPageLinks(`<a href="/1">${"word ".repeat(1000)}</a>`).links[0]!.text).toHaveLength(200);
  });
  it("takes the first base only", () => {
    expect(readPageLinks(`<base target="_blank"><base href="/docs/"><base href="/no/">`).baseHref).toBe("/docs/");
    expect(readPageLinks(`<template><base href="/no/"></template>`).baseHref).toBeNull();
  });
});

describe("a hostile page cannot hold the process", () => {
  const under = (ms: number, html: string) => {
    const start = performance.now();
    const out = readPageLinks(html);
    expect(performance.now() - start).toBeLessThan(ms);
    return out;
  };
  // Each of these is about 8 MB; a quadratic reader would take minutes.
  it("one tag with two million attributes", () => { under(3000, `<a ${"a=1 ".repeat(2_000_000)}href="/x">x</a>`); });
  it("a million opened comments and quotes", () => { under(3000, `<!--${"<!--".repeat(2_000_000)}`); under(3000, `<a href="${"<a href='".repeat(900_000)}`); });
  it("a million unclosed links", () => {
    const out = under(3000, "<a href=/x>".repeat(700_000));
    expect(out.links).toHaveLength(5000);
    expect(out.truncated).toBe(true);
  });
  it("an address of megabytes is not decoded, only its start is kept", () => {
    const [link] = under(3000, `<a href="/${"a".repeat(8_000_000)}">x</a>`).links;
    expect(link!.href).toBeNull();
    expect(link!.raw).toHaveLength(MAX_HREF_CHARS + 1);
    expect(readPageLinks(`<a href="/${"a".repeat(MAX_HREF_CHARS - 1)}">x</a>`).links[0]!.href).toHaveLength(MAX_HREF_CHARS);
  });
  // 16 MB, the largest page read. parse5 on each address took 3 to 14 seconds.
  it.each([
    ["&", "&"], ["quotes", '"'], ["&lt;", "&lt;"], ["&a", "&a"], ["&#1;", "&#1;"], ["&amp;=", "&amp;="],
  ])("addresses and text full of %s", (_name, piece) => {
    const full = piece.repeat(Math.floor((MAX_HREF_CHARS - 2) / piece.length));
    const out = under(1500, `<a href='/&${full}'>${piece.repeat(300)}</a>`.repeat(3000));
    expect(out.links).toHaveLength(3000);
  });
  it("millions of different references: what is over the page's budget is not decoded", () => {
    let n = 0;
    const out = under(1500, Array.from({ length: 3000 }, () => `<a href='/${Array.from({ length: 400 }, () => `&#x${(n++).toString(16)};`).join("")}'>x</a>`).join(""));
    expect(out.links[0]!.href).toHaveLength(401);
    expect(out.links.at(-1)!.href).toBeNull();
  });
  it("a base address that is not decoded is reported", () => {
    expect(readPageLinks(`<base href="/${"a".repeat(MAX_HREF_CHARS)}"><base href="/x/">`)).toMatchObject({ baseHref: null, baseUnread: true });
    expect(readPageLinks(`<base href="/x/">`)).toMatchObject({ baseHref: "/x/", baseUnread: false });
  });
});
