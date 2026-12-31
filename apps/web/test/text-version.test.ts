// The Markdown version of a page (src/lib/text-version.mjs), made from small pages written here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { textVersion, textVersionUrl, writeTextVersions } from "../src/lib/text-version.mjs";

const HEAD = `<title>Prices · Strale</title><link rel="canonical" href="https://strale.io/pricing"><link rel="alternate" type="text/markdown" href="https://strale.io/pricing.md">`;
const page = (main: string, head = HEAD) => `<!DOCTYPE html><html><head>${head}</head><body><header>Menu</header><main><h1>Prices</h1>${main}</main><footer>Footer</footer></body></html>`;
/** What the page's own content becomes, below the title block and the heading. */
const body = (main: string) => textVersion(page(main))!.markdown.split("# Prices\n")[1].trim();

test("the title and the page's own address are at the top, then the main content only", () => {
  const { url, markdown } = textVersion(page("<p>One price per call.</p>"))!;
  assert.equal(url, "https://strale.io/pricing.md");
  assert.equal(markdown, `---\ntitle: "Prices · Strale"\nurl: https://strale.io/pricing\n---\n\n# Prices\n\nOne price per call.\n`);
});

test("a page's text version is at its address plus .md, and the homepage's at /index.md", () => {
  assert.equal(textVersionUrl("https://strale.io/tools/iban-validate"), "https://strale.io/tools/iban-validate.md");
  assert.equal(textVersionUrl("https://strale.io/"), "https://strale.io/index.md");
});

test("a page that does not announce a text version gets none", () => {
  assert.equal(textVersion(page("<p>Private.</p>", `<title>x</title><link rel="canonical" href="https://strale.io/audit">`)), null);
});

test("a page that cannot be converted stops the build", () => {
  assert.throws(() => textVersion(page("", HEAD.replace(/<title>.*<\/title>/, ""))), /no canonical address, title or <main>/);
  assert.throws(() => textVersion(page("", HEAD.replace("pricing.md", "prices.md"))), /should be https:\/\/strale\.io\/pricing\.md/);
  assert.throws(() => textVersion(page("").replace("<h1>Prices</h1>", "")), /no page heading/);
});

test("an error while converting names the page's file", () => {
  const dist = mkdtempSync(join(tmpdir(), "text-version-"));
  try {
    writeFileSync(join(dist, "pricing.html"), page("").replace("<h1>Prices</h1>", ""));
    assert.throws(() => writeTextVersions(dist), /No Markdown version of pricing\.html: .*no page heading/);
  } finally {
    rmSync(dist, { recursive: true });
  }
});

test("a link or picture whose address cannot be read stays as plain text", () => {
  assert.equal(body(`<p>See <a href="https://[bad">the register</a> and <img src="http://[bad" alt="a map">.</p>`), "See the register and a map.");
});

test("a control's label, group name and help go with it; the same elements without a control stay", () => {
  assert.equal(body(`<div class="field"><label for="a">Email</label><input id="a" aria-describedby="h"><p id="h">Work address.</p><p>We never share it.</p></div>
    <fieldset><legend>Access</legend><label><input type="checkbox"> Free</label><p>Two kinds.</p></fieldset>`), "We never share it.\n\nTwo kinds.");
  assert.equal(body(`<div class="field"><p>One.</p></div><fieldset><legend>Two.</legend></fieldset><p><label>Three.</label></p>`), "One.\n\nTwo.\n\nThree.");
});

test("menus, scripts, controls, decoration and hidden parts are left out", () => {
  const out = body(`<nav>Crumbs</nav><script>var a</script><style>b{}</style><form><label for="e">Email</label><input id="e" value="c"><button>Send</button><p>Free to try.</p></form>
    <svg><title>d</title></svg><span aria-hidden="true">1</span><p hidden>e</p><ul data-text-version="skip"><li>Shown twice</li></ul>`);
  assert.equal(out, "Free to try.");
});

test("a tab that is not selected is kept, under the name on its tab", () => {
  const out = body(`<div role="tablist"><button role="tab" id="t0">Shell</button><button role="tab" id="t1">Python</button></div>
    <div role="tabpanel" aria-labelledby="t0"><pre><code class="language-shell">curl -d '{"a": 1}'
  -X POST</code></pre></div>
    <div role="tabpanel" aria-labelledby="t1" hidden><pre><code>import os</code></pre></div>`);
  assert.equal(out, "**Shell**\n\n```shell\ncurl -d '{\"a\": 1}'\n  -X POST\n```\n\n**Python**\n\n```\nimport os\n```");
});

test("links are absolute, whether they were a path, an anchor or an address", () => {
  assert.equal(body(`<p><a href="/tools?free=1">Free</a>, <a href="#cap">cap</a>, <a href="https://x402.org/">x402</a></p>`),
    "[Free](https://strale.io/tools?free=1), [cap](https://strale.io/pricing#cap), [x402](https://x402.org/)");
});

test("a card that is one big link is linked by its name, and the rest is ordinary text", () => {
  assert.equal(body(`<ul><li><a href="/tools/a"><span class="card-tool-name">Tool A</span><span>Does a thing.</span><span class="num">€0.02</span></a></li></ul>`),
    "- [Tool A](https://strale.io/tools/a) Does a thing. €0.02");
});

test("things the layout keeps apart do not run together", () => {
  assert.equal(body(`<p><strong>327</strong><span>tools</span><span>€0.02</span></p>`), "**327** tools €0.02");
  assert.equal(body(`<div><a href="/a">A <svg></svg></a><a href="/b">B</a></div>`), "[A](https://strale.io/a) [B](https://strale.io/b)");
  assert.equal(body(`<p>€0.05<span aria-hidden="true">·</span>x402</p>`), "€0.05 · x402");
});

test("tables keep every cell: a cell over two rows is repeated, and the caption comes first", () => {
  assert.equal(body(`<table><caption>Per call</caption><thead><tr><th>Country</th><th>Tool</th><th>Price</th></tr></thead>
    <tbody><tr><td rowspan="2">Sweden</td><td>A</td><td>€0.05</td></tr><tr><td>B</td><td>€0.20</td></tr></tbody></table>`),
    "**Per call**\n\n| Country | Tool | Price |\n| - | - | - |\n| Sweden | A | €0.05 |\n| Sweden | B | €0.20 |");
});

test("terms with their descriptions become a list", () => {
  assert.equal(body(`<dl><div><dt>Price</dt><dd>€0.05</dd></div><div><dt>Source</dt><dd>VIES</dd></div></dl>`), "- **Price**: €0.05\n- **Source**: VIES");
});
