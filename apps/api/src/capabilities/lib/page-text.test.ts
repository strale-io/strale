import { describe, expect, it } from "vitest";
import { asksNotToBeCopied, plainText, readPageText } from "./page-text.js";
import { skipReason } from "./search-page-rules.js";

const text = (html: string) => readPageText(html).text;

describe("readPageText", () => {
  it("keeps the words and the line breaks, and drops code, menus and comments", () => {
    const page = readPageText(`<!doctype html><html><head><title> A &amp;\n B </title><style>p{}</style><script>if (a < b) "</p>"</script></head>
      <body><nav><a>Menu</a></nav><h1>Head<b>ing</b></h1><!-- <p>hidden</p> --><p>One
      two&nbsp;<a href="x>y">three</a>.</p><ul><li>a</li><li>b</li></ul><table><tr><td>k</td><td>v</td></tr></table>
      <svg><title>icon</title><text>x</text></svg><button>Accept</button><footer>Contact</footer>5 < 6 &copy; &#x1F600;</body></html>`);
    expect(page.title).toBe("A & B");
    expect(page.text).toBe("Heading\nOne two three.\na\nb\nk v\n5 < 6 © 😀");
  });

  it("keeps the lines of preformatted text", () => {
    expect(text("<p>Code:</p><pre>a {\n    b  c\n}\n\n\n\nd</pre>")).toBe("Code:\na {\n    b  c\n}\n\nd");
  });

  it("prefers the main part when it has enough text", () => {
    const long = "word ".repeat(60).trim();
    expect(text(`<div>Sidebar</div><main><p>${long}</p></main><div>Related</div>`)).toBe(long);
    expect(text("<div>Sidebar</div><main>Short</main>")).toBe("Sidebar\nShort");
  });

  it("drops what the page marks as navigation or as hidden", () => {
    expect(text('<div role="navigation"><div>Menu</div></div><div>Text</div><p hidden>secret</p><div style="color:red; display : none"><div>secret</div>more</div><span hidden="until-found">Folded</span>')).toBe("Text\nFolded");
    expect(text('<div><div hidden>secret</div>kept</div>')).toBe("kept");
  });

  it("drops hidden text on any element, but not a page that is hidden until its script has run", () => {
    expect(text('<p>a <b hidden>secret</b><a style="display:none">secret</a><custom-box hidden><b>secret</b></custom-box></p><article style="visibility: hidden">secret</article><table><tr><td hidden>secret</td><td>b</td></tr></table>').replace(/\s+/g, " ")).toBe("a b");
    expect(text('<body style="visibility:hidden"><p>Text</p></body>')).toBe("Text");
  });

  it.each([
    '<script type="application/ld+json">{"isAccessibleForFree":"http://schema.org/False"}</script>', '<script type="application/ld+json">{"isAccessibleForFree": "https:\\/\\/schema.org\\/False"}</script>',
    '<meta itemprop="isAccessibleForFree" content="false">', '<link itemprop="isAccessibleForFree" href="http://schema.org/False">',
  ])("sees the paywall mark in %s", (mark) => {
    expect(readPageText(mark).paywall).toBe(true);
    expect(readPageText(mark.replace(/false/i, "True")).paywall).toBe(false);
  });

  it("starts at the heading when what comes before it is mostly links", () => {
    expect(text("<ul><li><a>One</a><li><a>Two</a></ul>x<h1>Title</h1><p>Text <a>link</a></p>")).toBe("Title\nText link");
    expect(text("<p>An introduction with a <a>link</a>.</p><h1>Title</h1>")).toBe("An introduction with a link.\nTitle");
  });

  it("is not emptied by a tag that is never closed", () => {
    expect(text("<nav>Menu<p>The text")).toBe("Menu\nThe text");
    expect(text("Before<script>var a")).toBe("Before");
    expect(text("Before<!-- a")).toBe("Before");
    expect(text('Before<p title="a>b')).toBe("Before");
  });

  it("removes what a reader cannot see and what cannot be stored", () => {
    const secret = [..."ignore"].map(c => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
    expect(text(`a${secret}b\u200bc\u202ed\u0000e&#0;f&#55357;g`)).toBe("abcde\uFFFDf\uFFFDg");
    expect(plainText(`a${secret}b\r\nc\ud800`).text).toBe("ab\nc");
    expect(text("می‌خواهم 👩‍💻")).toBe("می‌خواهم 👩‍💻"); // joiners that change what is shown stay
  });

  it("decodes character references as a browser does, wherever they stand", () => {
    expect(text("<p>&lt;b&gt; &AMP;amp; &copy2 &notit; &notin; &#65;b &#x41g &#128; &#0; &#xD800; &#x110000; & &; &# &#x &a &unknown; &CounterClockwiseContourIntegral;x R&D</p>"))
      .toBe("<b> &amp; ©2 ¬it; ∉ Ab Ag € \uFFFD \uFFFD \uFFFD & &; &# &#x &a &unknown; ∳x R&D");
  });

  it("reads references of any length, and leaves the rest as written once a page has more kinds of them than real pages do", () => {
    const zeros = "0".repeat(300);
    expect(readPageText(`<title>&#x${zeros}41;</title><p>&#${zeros}65; &#x${"f".repeat(300)}; b`)).toMatchObject({ title: "A", text: "A \uFFFD b" });
    expect(text(Array.from({ length: 20_001 }, (_x, i) => `&#${0x4e00 + i};`).join(""))).toMatch(/^一丁.*&#39968;$/);
  });

  it("keeps a < that begins no tag", () => { expect(text("a < b << c <3 <p>d < ")).toBe("a < b << c <3\nd <"); });

  it.each([
    ["news", '<script type="application/ld+json">{"@type":"NewsArticle"}</script>'], ["news", '<div typeof="NewsArticle">'], ["news", '<meta name="news_keywords" content="x">'], ["profile", '<meta property="og:type" content="profile">'],
    ["paywall", '<meta itemprop="isAccessibleForFree" content="false">'], ["optOut", '<meta name="robots" content="noai">'], ["optOut", '<meta name="tdm-reservation" content="1">'],
  ] as const)("stops at a mark for %s in a long page, and reads a short one to the end", (mark, html) => {
    const words = "word ".repeat(20);
    expect(readPageText(`${html}<p>${words}`)).toMatchObject({ [mark]: true, text: words.trim() });
    expect(readPageText(`${html}<p>${"word ".repeat(20_001)}`)).toMatchObject({ [mark]: true, text: "" });
  });

  it("does not take a word in the text for a mark", () => {
    const page = readPageText('<p>"NewsArticle" and "isAccessibleForFree": false and nosnippet</p><b typeof="NewsArticleList sioc:Item">x</b><script>x = {"@type":"NewsArticle"}</script><script type="application/ld+json">{"@type":"Article","author":{"@type":"Person"}}</script>');
    expect(page).toMatchObject({ news: false, profile: false, paywall: false, optOut: false, password: false });
  });

  it("reads robots rules by value", () => {
    for (const rule of ["noai", "index,noai", "NOSNIPPET", "none", "max-snippet:0", "strale: noarchive"]) expect(asksNotToBeCopied(rule), rule).toBe(true);
    for (const rule of [null, "", "index, follow", "noindex", "max-snippet:-1", "max-snippet:05x", "nonesuch"]) expect(asksNotToBeCopied(rule), String(rule)).toBe(false);
  });

  it.each([
    ["unclosed scripts", "<script "], ["unclosed navigation", "<nav>"], ["closed dropped parts", "<nav></nav></footer>"], ["bare <", "<"], ["comments", "<!--"],
    ["one tag with many attributes", " a=1"], ["quotes", '<a b="'], ["references", "&am"], ["different references", ""], ["long references", `&#x${"0".repeat(500)}41;`], ["spaces", "  "], ["lines", "\n<br>"], ["cells", "<td>"], ["hidden parts", "<div hidden>"], ["hidden parts, closed", "<p hidden>a</p>"], ["open inline parts", "<b>"], ["hidden inline parts", "<b hidden>a"], ["title ends", "<title></titl"],
    ["structured data", '<script type="application/ld+json">"isAccessibleForFree"  </script>'],
  ])("reads 2 MB of %s in one pass", (_name, unit) => {
    const started = performance.now();
    const body = _name === "different references" ? Array.from({ length: 220_000 }, (_x, i) => `&#${i + 1000};`).join("") : unit.repeat(Math.ceil(2e6 / unit.length));
    readPageText((_name.startsWith("one tag") ? "<p" : "") + body);
    readPageText(`<pre>${body}`);
    expect(performance.now() - started).toBeLessThan(6000);
  });
});

describe("skipReason", () => {
  it.each([
    "https://en.wikipedia.org/wiki/HTTP", "https://www.rfc-editor.org/rfc/rfc9110.html", "https://www.iana.org/help/example-domains",
    "https://docs.python.org/3/library/time.html", "https://newsletter.example.com/archive", "https://www.example.com/blog/2026/12/post",
    "https://time.is/", "https://archive.org/details/x", "https://notnorthdata.com/x", "https://find-and-update.company-information.service.gov.uk/company/1", "https://docs.aws.amazon.com/x", "https://www.algolia.com/doc/x", "https://notycombinator.com/x", "https://notcnn.com.example/x", "https://example.com/newsroom-software", "https://example.com/blog/log-in-with-a-key",
    // Other companies, whose names are the names of listed sites or begin with them.
    "https://www.newyorker.de/x", "https://www.dnb.no/x", "https://www.kompass.de/x", "https://people.co.uk/x", "https://help.yahoo.com/x", "https://www.pinterestingthings.com/x", "https://forbes.github.io/x",
    "https://www.google.com/amphtml-guide", "https://192.0.2.1/x",
  ])("opens %s", (url) => { expect(skipReason(url)).toBeNull(); });

  it.each([
    ["https://www.bbc.co.uk/x", "news_or_magazine"], ["https://amp.theguardian.com/x", "news_or_magazine"], ["https://x.news/a", "news_or_magazine"],
    ["https://www.irishtimes.example/a", "news_or_magazine"], ["https://WWW.CNN.COM./a", "news_or_magazine"], ["https://example.com/en/News/item", "news_or_magazine"], ["https://example.com/news", "news_or_magazine"],
    ["https://m.youtube.com/watch", "social_or_people_page"], ["https://www.google.com/search?q=x", "site_not_allowed"], ["https://x.com/a", "site_not_allowed"],
    ...["opencorporates.com/companies/gb/1", "www.endole.co.uk/x", "companycheck.co.uk/x", "www.northdata.de/x", "www.northdata.fr/x", "northdata.co.uk/x", "www.hoovers.com/x", "www.largestcompanies.com/x",
      "archive.is/x", "archive.ph/x", "archive.today/x", "12ft.io/https://www.nytimes.com/x", "web.archive.org/web/2020/https://www.nytimes.com/x"].map(a => [`https://${a}`, "site_not_allowed"]),
    // The same site under another country's domain.
    ...["www.forbes.fr", "www.vogue.co.uk", "www.businessinsider.de", "www.wired.it", "www.huffingtonpost.co.uk", "www.theguardian.co.uk", "www.elle.se", "qz.com", "theconversation.com", "www.thelocal.se", "www.thelocal.de", "www.tomshardware.com", "9to5mac.com", "www.yahoo.com"].map(h => [`https://${h}/x`, "news_or_magazine"]),
    ...["www.pinterest.de", "www.pinterest.co.uk", "pinterest.com.au", "www.ancestry.co.uk", "www.myheritage.de", "www.whitepages.com.au", "mastodon.online"].map(h => [`https://${h}/x`, "social_or_people_page"]),
    ...["www.glassdoor.co.uk", "www.glassdoor.de", "de.linkedin.cn", "www.creditsafe.fr"].map(h => [`https://${h}/x`, "site_not_allowed"]),
    // Sites whose terms restrict automated collection.
    ...["news.ycombinator.com/item?id=1", "www.ycombinator.com/companies/x", "hn.algolia.com/?q=x", "hn.algolia.com/api/v1/items/1"].map(a => [`https://${a}`, "site_not_allowed"]),
    // Services that hand out copies of any page.
    ...["r.jina.ai/https://example.com/x", "translate.google.com/translate?u=https://example.com", "translate.google.de/x", "www.google.com/amp/s/example.com/x", "www.google.co.uk/amp/s/example.com/x",
      "www.bing.com/amp/s/example.com/x", "arquivo.pt/wayback/2010/x", "perma.cc/AB", "webarchive.nationalarchives.gov.uk/ukgwa/x", "wayback.archive-it.org/1/x"].map(a => [`https://${a}`, "site_not_allowed"]),
    ["https://lnkd.in/x", "social_or_people_page"], ["https://fb.com/x", "social_or_people_page"],
    ["https://example.com/wp-login.php", "login_or_paywall"], ["https://user:pw@example.com/", "login_or_paywall"], ["mailto:a@example.com", "not_a_web_page"], ["not an address", "not_a_web_page"],
  ])("does not open %s", (url, reason) => { expect(skipReason(url)).toBe(reason); });
});

describe("readPageText as Markdown", () => {
  const md = (html: string) => readPageText(html, { whole: true, markdownFrom: "https://example.com/docs/page" }).text;

  it("writes headings, paragraphs, lists and code", () => {
    expect(md(`<h1><a href="#top">Title</a><a href="#top">¶</a></h1><div>Lead</div><p>One
      two.</p><h2></h2><h3><div>Sub</div></h3><ul><li><p>a</p></li><li></li><li>b<ol><li>x</li><li>y</li></ol></li></ul><p>Use <code>npm ci</code>.</p><pre><code>
if (a) {
  b("&lt;p&gt;");
}
</code></pre><p>End</p>`)).toBe([
      "# Title", "", "Lead", "", "One two.", "", "### Sub", "", "- a", "- b", "  1. x", "  2. y", "",
      "Use `npm ci`.", "", "```", "if (a) {", '  b("<p>");', "}", "```", "", "End",
    ].join("\n"));
  });

  it("makes links absolute, and keeps only those that lead somewhere", () => {
    expect(md('<p>See <a href="../a (1)?x=1&copy=2&amp;y=3">the page</a>, <a href="#note">1</a>, <a href="javascript:go()">go</a>, <a href="mailto:a@b.example">mail</a> and <a href="/img"><img src="x"></a>end.</p>'))
      .toBe("See [the page](https://example.com/a%20%281%29?x=1&copy=2&y=3), 1, go, [mail](mailto:a@b.example) and end.");
  });

  it("puts a link around a heading's words, and the address of a card below it", () => {
    expect(md('<a href="/a"><h2>News</h2></a><a href="/b"><h3>Card</h3><p>Words</p></a>'))
      .toBe("## [News](https://example.com/a)\n\n### Card\n\nWords\n\n<https://example.com/b>");
  });

  it("keeps a place for every table cell, so that no value moves under another heading", () => {
    expect(md("<table><tr><th></th><th>Price</th><th>Stock</th></tr><tr><td>A </td><td></td><td>2</td></tr><tr><td></td><td>5<td></tr><tr><td><p>B|b</p></td><td><div>6</div><div>7</div></td><td><a href='/c'>c</a></td></tr></table>"))
      .toBe("| | Price | Stock |\n| A | | 2 |\n| | 5 | |\n| B\\|b | 6 7 | [c](https://example.com/c) |");
  });

  it("keeps the columns of a table whose cells cover several rows or columns, or are not shown", () => {
    expect(md("<table><tr><td rowspan=2>A</td><td>1</td><td rowspan=3>x</td></tr><tr><td>2</td></tr><tr><td colspan=2>B</td></tr><tr><td hidden>no</td><td>C</td><td>3</td></tr></table>"))
      .toBe("| A | 1 | x |\n| | 2 | |\nB\n| C | 3 |");
  });

  // Each of these threw a TypeError, or moved a value under another heading, until the second review (2027-01-01).
  it.each([
    ["a template in a row", "<table><tr><template x-for=c><td>a</td><td>b</td></template></tr></table>", ""],
    ["a template between headings", "<table><tr><th>N</th><template><th>a</th></template><th>V</th></tr><tr><td>1</td><td>2</td></tr></table>", "| N | V |\n| 1 | 2 |"],
    ["a template before the first cell", "<table><tr><template><td>a</td></template><td>N</td><td>V</td></tr></table>", "| N | V |"],
    ["cells in noscript", "<table><tr><td>N</td><noscript><td>a</td><td>b</td></noscript><td>V</td></tr></table>", "| N | V |"],
    ["cells in a hidden form", "<table><tr><form hidden><td>a</td></form><td>N</td><td>V</td></tr></table>", "| N | V |"],
    ["a hidden block that closes after its row has", "<table><tr><td>N</td><td>V</td><div hidden><td>a</td></tr><tr><td>b</td></div></tr><tr><td>1</td><td>2</td></tr></table>", "| N | V |\n| 1 | 2 |"],
    ["a footer that closes before its row does", "<table><tr><td>N</td><td>V</td></tr><footer><tr><td>a</td><td>b</footer><tr><td>1</td><td>2</td></tr></table>", "| N | V |\n| 1 | 2 |"],
    ["a template whose cells cover the rows below", "<table><tr><td>N</td><td>V</td></tr><template><tr><td rowspan=3>a</td></tr></template><tr><td>1</td><td>2</td></tr></table>", "| N | V |\n| 1 | 2 |"],
    ["an empty cell, and a hidden part that starts where the cell does", "<table><tr><td>N</td><td><div hidden>a</div></td><td>V</td></tr></table>", "| N | | V |"],
    ["a hidden table in a cell", "<table><tr><td>N</td><td>V<table hidden><tr><td>a</td></tr></table></td></tr></table>", "| N | V |"],
  ])("keeps the columns of a table with %s", (_what, html, expected) => { expect(md(html)).toBe(expected); });

  it("leaves nothing of a hidden element behind, and nothing open", () => {
    expect(md("<pre hidden>a</pre><p>One</p><code hidden>b</code><div hidden><ul><li><pre>c</div><p>Two  words</p><ul><li><span hidden>d</span>x</li></ul>"))
      .toBe("One\n\nTwo words\n\n- x");
  });

  it("reads any run of tags without failing, and a page with hidden parts as the page without them", () => {
    let seed = 7;
    const next = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const names = ["table", "tr", "td", "th", "tbody", "template", "noscript", "footer", "nav", "form", "div", "p", "ul", "li", "h1", "pre", "code", "a", "main", "span"];
    for (let i = 0; i < 15_000; i++) {
      md(Array.from({ length: 3 + next(25) }, () => {
        const name = names[next(names.length)]!;
        return ["text ", `</${name}>`, `<${name}>`, `<${name} hidden>`, `<${name} href=/x colspan=2 rowspan=2>`][next(5)]!;
      }).join(""));
    }
    const hide = ["<template>?</template>", "<noscript>?</noscript>", "<form hidden>?</form>", "<footer>?</footer>"];
    for (let i = 0; i < 3_000; i++) {
      const row = (hidden: boolean) => `<tr>${Array.from({ length: next(5) }, () => {
        const cell = `<td${["", "", " colspan=2", " rowspan=2"][next(4)]}>${next(3) ? `w${next(99)}` : ""}</td>`;
        return hidden && next(3) === 0 ? `\u0001${hide[next(4)]!.replace("?", next(3) ? cell : row(false))}\u0002` : cell;
      }).join("")}</tr>`;
      const page = `<table>${Array.from({ length: 3 }, () => row(true)).join("")}</table>`;
      expect(md(page.replace(/[\u0001\u0002]/g, "")), page).toBe(md(page.replace(/\u0001[^\u0002]*\u0002/g, "")));
    }
  }, 60_000);

  it("writes the cells of a layout table one below the other", () => {
    expect(md("<table><tr><td>Menu</td><td><h1>Head</h1><p>Text</p><table><tr><td>a</td><td></td><td>b</td></tr></table></td></tr></table>"))
      .toBe("Menu\n\n# Head\n\nText\n\n| a | | b |");
    expect(md(`<table><tr><td>a</td><td>${"word ".repeat(300)}</td></tr></table>`)).toBe(`a\n${"word ".repeat(300).trim()}`);
  });

  it("does not let a few bytes ask for millions of cells", () => {
    expect(md(`<table>${"<tr><td colspan=1000 rowspan=1000>x<td rowspan=1000>y".repeat(5_000)}</table>`).length).toBeLessThan(200_000);
  });

  it("reads links against the page's first <base>", () => {
    const link = '<p><a href="a?x=1&amp;y=2">a</a></p>';
    expect(md(`<base target="_blank"><base href="/other/?p&amp;q"><base href="/second/">${link}`)).toBe("[a](https://example.com/other/a?x=1&y=2)");
    expect(md(`<base href="https://cdn.example.org/v1/">${link}`)).toBe("[a](https://cdn.example.org/v1/a?x=1&y=2)");
    expect(md(`<base href="javascript:x">${link}`)).toBe("[a](https://example.com/docs/a?x=1&y=2)");
  });

  it("keeps a list number that is the page's own text", () => {
    expect(md("<table><tr><td>1.</td></tr><tr><td>First</td></tr></table>")).toBe("1.\nFirst");
  });

  it("is not held up by hostile markup", () => {
    const started = performance.now();
    md(`<a href=x><pre>${" ".repeat(500_000)}x</pre></a>`);
    for (const unit of ["<a href=x>", "<li><a hreflang=x href=x>", "<ul>", "<pre>", "<a href=x><h1>", "<td>", "<table><tr><td>", "<tr><td>x<td>", "<table><tr><td rowspan=99>x<td>", "<code>", "</a>", "&a;"]) {
      md(unit.repeat(100_000));
    }
    expect(performance.now() - started).toBeLessThan(15_000);
  }, 20_000);
});

describe("readPageText for a page the caller named", () => {
  const translations = '<h1>Stockholm</h1><ul><li><a hreflang="ab" href="/ab">Аԥсшәа</a></li> <li class="x"><a hreflang="fi" href="/fi">Tukholma</a> </li></ul>';

  it("leaves out the list of the same page in other languages, and no other link with a language", () => {
    const body = `${translations}<ul><li>See <a hreflang="fr" href="/fr">the French law</a></li><li><a hreflang="fr" href="/fr">The law</a>, in French</li></ul>`;
    expect(readPageText(body, { whole: true }).text).toBe("Stockholm\nSee the French law\nThe law, in French");
    expect(readPageText(body, { whole: true, markdownFrom: "https://example.com/" }).text)
      .toBe("# Stockholm\n\n- See [the French law](https://example.com/fr)\n- [The law](https://example.com/fr), in French");
    expect(readPageText(translations).text).toBe("Stockholm\nАԥсшәа\nTukholma");
  });

  it("reads a long page to its end, whatever it says about itself", () => {
    const long = `<meta property="og:type" content="profile"><p>${"word ".repeat(30_000)}</p>`;
    expect(readPageText(long).text).toBe("");
    expect(readPageText(long, { whole: true }).text).toHaveLength(149_999);
  });
});
