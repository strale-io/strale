import { test } from "node:test";
import assert from "node:assert/strict";
import { labelledLink, signupLabel } from "../src/lib/signup-label.ts";

const page = "https://strale.io/signup";
test("a visit becomes one of our own words", () => {
  for (const [href, referrer, label] of [
    [page, "", "website"],
    [page, "https://strale.io/tools", "website"],
    [page, "https://www.google.com/search?q=jane%40example.test", "search-engine"],
    [page, "https://www.google.co.uk/", "search-engine"],
    [page, "https://duckduckgo.com/", "search-engine"],
    [page, "https://t.co/abc", "x"],
    [page, "https://news.ycombinator.com/item?id=1", "hacker-news"],
    [page, "https://github.com/someone/private-name", "github"],
    [page, "https://chatgpt.com/c/123", "chatgpt-referral"],
    [page, "https://www.linkedin.com/feed/", "linkedin"],
    [page, "https://jane-doe.example/blog", "other-site"],
    [page, "android-app://com.example.reader/", "other-site"],
    [`${page}?src=claude-dir`, "https://claude.ai/", "claude-dir"],
    [`${page}?src=free-tier-limit`, "", "free-tier-limit"],
    [`${page}?utm_source=x&utm_medium=organic_social`, "https://t.co/abc", "x"],
    [`${page}?utm_source=chatgpt.com`, "", "chatgpt-referral"],
    [`${page}?utm_source=pypi-readme`, "", "pypi-readme"],
    ["not an address", "https://t.co/abc", "website"],
  ] as const) assert.equal(signupLabel(href, referrer), label, `${href} from ${referrer}`);
});
test("text in the address is never sent on", () => {
  for (const q of ["src=jane-doe", "utm_source=jane-doe", "utm_source=jane.example", "src=%3Cscript%3E"])
    assert.equal(signupLabel(`${page}?${q}`, ""), "website");
});
test("the label follows public links only, and never replaces one that is there", () => {
  const base = "https://strale.io/tools";
  assert.equal(labelledLink("/signup?tool=iban-validate#x", base, "search-engine"), "/signup?tool=iban-validate&src=search-engine#x");
  for (const href of ["#main", "mailto:test@example.invalid", "https://example.invalid/", "/audit/fixture?token=private", "/topup", "/signup?src=website"])
    assert.equal(labelledLink(href, base, "search-engine"), href);
  assert.equal(labelledLink("/signup", base, "website"), "/signup");
  assert.equal(labelledLink("/signup", `${base}?utm_source=x`, "x"), "/signup");
});
