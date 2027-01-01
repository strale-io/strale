import { test } from "node:test";
import assert from "node:assert/strict";
import { signupSource } from "../src/lib/signup-source.ts";

const page = "https://strale.io/signup";
test("the referring site or our own link becomes one fixed word", () => {
  for (const [href, referrer, src] of [
    [page, "https://www.google.com/search?q=jane%40example.test", "search-engine"],
    [page, "https://www.google.co.uk/", "search-engine"],
    [page, "https://docs.google.com/document/d/private", "other-site"],
    [page, "https://gist.github.com/someone/private-name", "github"],
    [page, "https://notgithub.com/", "other-site"],
    [page, "https://github.com.example.net/", "other-site"],
    [page, "https://www.google.com.example.net/", "other-site"],
    [page, "https://jane-doe.example/blog", "other-site"],
    [page, "android-app://com.example.reader/", "other-site"],
    [`${page}?src=npm-readme`, "", "npm-readme"],
    [`${page}?src=free-tier-limit`, "https://strale.io/tools", "free-tier-limit"],
    [`${page}?utm_source=clay-template&utm_medium=listing&utm_campaign=d9`, "", "clay-template"],
    [`${page}?src=smithery&utm_source=smithery&utm_medium=listing&utm_campaign=distribution-d0-d1`, "", "smithery"],
    [`${page}?src=smithery`, "", "smithery"],
    [`${page}?utm_source=linkedin`, "android-app://com.linkedin.android/", "linkedin"],
    [`${page}?utm_source=x&src=npm-readme`, "", "x"],
  ] as const) assert.deepEqual(signupSource(href, referrer), { src }, `${href} from ${referrer}`);
});
test("the real referrer beats the address, which cannot claim a kind of site", () => {
  assert.deepEqual(signupSource(`${page}?src=search-engine`, "https://jane-doe.example/"), { src: "other-site" });
  assert.deepEqual(signupSource(`${page}?src=search-engine`, "https://github.com/"), { src: "github" });
  assert.deepEqual(signupSource(`${page}?src=npm-readme&utm_source=x`, "https://www.reddit.com/"), { src: "reddit" });
  assert.deepEqual(signupSource(`${page}?src=search-engine`, ""), {});
});
test("nothing is sent when neither says, and text in the address never is", () => {
  for (const referrer of ["", "not an address", "https://strale.io/tools", "https://www.strale.dev/"]) assert.deepEqual(signupSource(page, referrer), {});
  for (const q of ["src=jane-doe", "utm_source=jane.example", "src=%3Cscript%3E", "src=toString"]) assert.deepEqual(signupSource(`${page}?${q}`, ""), {});
});
