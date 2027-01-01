// The logic behind /new-key. Run: node --test --experimental-strip-types test/new-key.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanCode, confirmErrorMessage, requestErrorMessage } from "../src/lib/new-key.ts";
import { RECOVERY_TOKEN_TTL_MINUTES } from "../src/lib/code-facts.ts";

const page = (path: string) => readFileSync(resolve(import.meta.dirname, "../src", path), "utf8");

test("a code copied with spaces or line breaks is sent as the code alone", () => {
  assert.equal(cleanCode("  ab12\n cd34\t"), "ab12cd34");
});

test("asking for a code: each refusal says what to do", () => {
  assert.equal(requestErrorMessage(400, "s@x"), "Please enter a valid email address.");
  assert.match(requestErrorMessage(429, "s@x"), /wait five minutes/);
  for (const status of [500, 503]) assert.match(requestErrorMessage(status, "s@x"), /email s@x\.$/);
});

test("only an answer that is certain to have changed nothing leaves out the warning about the old key", () => {
  for (const status of [400, 401, 429]) assert.doesNotMatch(confirmErrorMessage(status, 30), /old key|old one/);
  for (const status of [null, 200, 500, 502, 503]) assert.match(confirmErrorMessage(status, 30), /old one may have stopped working/);
  assert.match(confirmErrorMessage(401, 30), /older than 30 minutes/);
});

test("the wait and the code's life on the page are the API's", () => {
  const auth = readFileSync(resolve(import.meta.dirname, "../../api/src/routes/auth.ts"), "utf8");
  for (const scope of ["auth-recover", "auth-recover-confirm"]) assert.match(auth, new RegExp(`windowSeconds: 300, max: \\d+, scope: "${scope}"`));
  assert.equal(RECOVERY_TOKEN_TTL_MINUTES, 30);
});

test("the fields have no name, so a native submit puts nothing in the address", () => {
  for (const [input] of page("pages/new-key.astro").matchAll(/<input[^>]*>/g)) assert.doesNotMatch(input, /\sname=/);
});

test("the places where people look for a lost key link to the page", () => {
  for (const file of ["pages/signup.astro", "pages/topup.astro", "pages/docs/index.astro", "pages/docs/api.astro"]) assert.match(page(file), /href="\/new-key"/, file);
  assert.match(page("components/Footer.astro"), /"\/new-key"/);
});
