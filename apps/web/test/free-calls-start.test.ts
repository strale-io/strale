// The site says when the account limit starts only while that is still ahead: every page takes the
// sentence from FREE_CALLS_START, worked out when the site is built.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { EARLIER_ACCOUNTS_LIMITED_FROM } from "../../api/src/lib/free-calls-start.ts";

const start = Date.parse(EARLIER_ACCOUNTS_LIMITED_FROM);

async function builtAt(ms: number): Promise<string> {
  mock.timers.enable({ apis: ["Date"], now: ms });
  try {
    // The query gives each clock its own copy of the module.
    return (await import(`../src/lib/code-facts.ts?at=${ms}`)).FREE_CALLS_START;
  } finally {
    mock.timers.reset();
  }
}

test("a build before the start says when the limit starts", async () => {
  assert.match(await builtAt(start - 1000), /^The monthly limit for accounts starts on /);
});

test("a build from the start on says nothing about it", async () => {
  assert.equal(await builtAt(start), "");
});
