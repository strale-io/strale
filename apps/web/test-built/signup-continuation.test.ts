import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const dist = resolve(import.meta.dirname, "../dist");
test("built free and paid tool pages carry their selection in desktop and mobile signup links", () => {
  // A paid page links to signup from the header CTA as well as the desktop and
  // mobile call panels; a free page's header CTA goes to the try-it form.
  for (const [slug, links] of [["pdf-extract", 3], ["iban-validate", 2]] as const) {
    const html = readFileSync(resolve(dist, `tools/${slug}.html`), "utf8");
    assert.equal(html.match(new RegExp(`href="/signup\\?tool=${slug}"`, "g"))?.length, links);
    assert.doesNotMatch(html, /href="\/signup"/, "every signup link keeps the tool selection");
    assert.match(html, /id="call-title"/);
  }
  const home = readFileSync(resolve(dist, "index.html"), "utf8");
  assert.doesNotMatch(home, /href="\/signup\?tool=/);
});

test("built signup ships the actual catalogue allowlist and an initially hidden continuation", () => {
  const html = readFileSync(resolve(dist, "signup.html"), "utf8");
  const encoded = html.match(/data-signup-tools="([^"]+)"/)?.[1];
  assert.ok(encoded);
  const tools = JSON.parse(encoded.replaceAll("&#34;", '"').replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  assert.ok(tools.some((t: { slug: string; name: string }) => t.slug === "pdf-extract" && t.name === "PDF Data Extraction"));
  assert.match(html, /data-signup-continuation hidden/);
  assert.match(html, /data-signup-general-steps/);
});

test("built signup states the Terms and Privacy notice inside the form, before the submit button", () => {
  const html = readFileSync(resolve(dist, "signup.html"), "utf8");
  const form = html.match(/<form[^>]*data-signup-form[^>]*>([\s\S]*?)<\/form>/)?.[1];
  assert.ok(form, "the signup form is in the page");
  const notice = form.indexOf("data-signup-terms");
  const submit = form.indexOf('type="submit"');
  assert.ok(notice !== -1 && submit !== -1 && notice < submit, "the notice comes before the button that creates the account");
  const p = form.slice(notice, form.indexOf("</p>", notice));
  assert.match(p, /By creating an account, you agree to the/);
  assert.match(p, /href="\/terms"[^>]*>Terms of Service<\/a>/);
  assert.match(p, /href="\/privacy"[^>]*>Privacy Policy<\/a>/);
});

test("built signup offers a free first call, a copy of it with a place for the key, and only tools on sale", () => {
  const html = readFileSync(resolve(dist, "signup.html"), "utf8");
  const slug = html.match(/data-first-call[^>]*data-slug="([^"]+)"/)?.[1];
  assert.ok(slug, "the first call names its tool");
  // The tool page says what the tool costs: the first call must be one of the free ones.
  const tool = readFileSync(resolve(dist, `tools/${slug}.html`), "utf8");
  assert.match(tool, /See the API call/, `${slug} is a free tool`);
  assert.match(html, /YOUR_API_KEY/);
  assert.match(html, /data-signup-before/, "the other ways to get a key can be put away after sign-up");
  const next = html.match(/data-signup-general-steps[\s\S]*?<\/ul>/)?.[0] ?? "";
  const links = [...next.matchAll(/<a[^>]*href="\/tools\/([^"#]+)#call-title"[^>]*>/g)];
  assert.ok(links.length >= 3, "at least three tools to try next");
  for (const [tag, next] of links) {
    assert.ok(existsSync(resolve(dist, `tools/${next}.html`)), `${next} has a page`);
    assert.match(tag, /target="_blank"/, "the key is shown once, so links keep this page open");
  }
});
