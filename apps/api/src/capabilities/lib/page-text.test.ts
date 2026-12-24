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

  it("does not take a word in the text for a mark", () => {
    const page = readPageText('<p>"NewsArticle" and "isAccessibleForFree": false and nosnippet</p><script>x = {"@type":"NewsArticle"}</script><script type="application/ld+json">{"@type":"Article","author":{"@type":"Person"}}</script>');
    expect(page).toMatchObject({ news: false, profile: false, paywall: false, optOut: false, password: false });
  });

  it("reads robots rules by value", () => {
    for (const rule of ["noai", "index,noai", "NOSNIPPET", "none", "max-snippet:0", "strale: noarchive"]) expect(asksNotToBeCopied(rule), rule).toBe(true);
    for (const rule of [null, "", "index, follow", "noindex", "max-snippet:-1", "max-snippet:05x", "nonesuch"]) expect(asksNotToBeCopied(rule), String(rule)).toBe(false);
  });

  it.each([
    ["unclosed scripts", "<script "], ["unclosed navigation", "<nav>"], ["closed dropped parts", "<nav></nav></footer>"], ["bare <", "<"], ["comments", "<!--"],
    ["one tag with many attributes", " a=1"], ["quotes", '<a b="'], ["references", "&am"], ["spaces", "  "], ["lines", "\n<br>"], ["cells", "<td>"], ["hidden parts", "<div hidden>"], ["hidden parts, closed", "<p hidden>a</p>"], ["title ends", "<title></titl"],
    ["structured data", '<script type="application/ld+json">"isAccessibleForFree"  </script>'],
  ])("reads 2 MB of %s in one pass", (_name, unit) => {
    const started = performance.now();
    readPageText((_name.startsWith("one tag") ? "<p" : "") + unit.repeat(Math.ceil(2e6 / unit.length)));
    readPageText(`<pre>${unit.repeat(Math.ceil(2e6 / unit.length))}`);
    expect(performance.now() - started).toBeLessThan(6000);
  });
});

describe("skipReason", () => {
  it.each([
    "https://en.wikipedia.org/wiki/HTTP", "https://www.rfc-editor.org/rfc/rfc9110.html", "https://www.iana.org/help/example-domains",
    "https://docs.python.org/3/library/time.html", "https://newsletter.example.com/archive", "https://www.example.com/blog/2026/12/post",
    "https://time.is/", "https://docs.aws.amazon.com/x", "https://notcnn.com.example/x", "https://example.com/newsroom-software", "https://example.com/blog/log-in-with-a-key",
  ])("opens %s", (url) => { expect(skipReason(url)).toBeNull(); });

  it.each([
    ["https://www.bbc.co.uk/x", "news_or_magazine"], ["https://amp.theguardian.com/x", "news_or_magazine"], ["https://x.news/a", "news_or_magazine"],
    ["https://www.irishtimes.example/a", "news_or_magazine"], ["https://WWW.CNN.COM./a", "news_or_magazine"], ["https://example.com/en/News/item", "news_or_magazine"], ["https://example.com/news", "news_or_magazine"],
    ["https://m.youtube.com/watch", "social_or_people_page"], ["https://www.google.com/search?q=x", "site_not_allowed"], ["https://x.com/a", "site_not_allowed"],
    ["https://example.com/wp-login.php", "login_or_paywall"], ["https://user:pw@example.com/", "login_or_paywall"], ["mailto:a@example.com", "not_a_web_page"], ["not an address", "not_a_web_page"],
  ])("does not open %s", (url, reason) => { expect(skipReason(url)).toBe(reason); });
});
