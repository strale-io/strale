// Nobody pays twice for one Zapier run: every paid check carries an
// idempotency key, and a run that ends without a result gives that key.
// All answers are mocked; nothing leaves the machine.
const assert = require("node:assert/strict");
const nock = require("nock");
const zapier = require("zapier-platform-core");
const App = require("..");
const { jobs } = require("../lib/jobs");
const fixtures = require("./fixtures/responses.json");

const appTester = zapier.createAppTester(App);
const KEY = "test-key-placeholder";
const ID = "synthetic-transaction";
const vat = { vat_number: "EXAMPLE" };
const person = { name: "Example Person" };

/** Answers the POSTs in turn and records what was sent. */
function api(...answers) {
  const sent = [];
  for (const answer of answers)
    nock("https://api.strale.io")
      .post("/v1/do")
      .query({ src: "zapier" })
      .reply(function (_uri, body) {
        sent.push({
          slug: body.capability_slug,
          body,
          key: [this.req.headers["idempotency-key"]].flat()[0],
          auth: [this.req.headers.authorization].flat()[0],
        });
        return answer;
      });
  return sent;
}
const run = (job, inputData, api_key = KEY) =>
  appTester(App.creates[job].operation.perform, {
    authData: { api_key },
    inputData,
  });
async function failure(promise) {
  let error;
  try {
    await promise;
  } catch (e) {
    error = e;
  }
  assert.ok(error, "expected an error");
  return error;
}
const keyIn = (e) => /Idempotency Key: ([\w-]+)/.exec(e.message)?.[1];
const collects = /Run this step again with the same inputs and this Idempotency Key/;
const done = (slug) => [200, fixtures[slug]];
// What the API answers to a repeated key: the record of the earlier run,
// in `result` and again at the top level.
// A test in apps/api keeps this file true.
const replayed = require("../../../apps/api/src/lib/do/__fixtures__/replayed-call.json");
const collected = (slug) => {
  const { output, provenance } = fixtures[slug].result;
  const own = { capability_used: slug, output, provenance };
  return [200, { ...replayed.completed, ...own, result: { ...replayed.completed.result, ...own } }];
};
const failedReplay = [200, replayed.failed];
const refused = (code, status = 400) => [
  status,
  { error_code: code, message: "Refused.", details: { retryable: true } },
];

describe("Zapier charge safety", () => {
  before(() => nock.disableNetConnect());
  after(() => nock.enableNetConnect());
  afterEach(() => {
    const pending = nock.pendingMocks();
    nock.cleanAll();
    assert.deepEqual(pending, []);
  });

  it("sends a new key with every run and keeps it out of the request body", async () => {
    const sent = api(done("vat-validate"), done("vat-validate"));
    await run("check_eu_vat", vat);
    await run("check_eu_vat", vat);
    assert.match(sent[0].key, /^[\w-]{20,}-vat-validate$/);
    assert.notEqual(sent[0].key, sent[1].key);
    assert.deepEqual(Object.keys(sent[0].body).sort(), [
      "capability_slug",
      "inputs",
      "max_price_cents",
      "timeout_seconds",
    ]);
  });

  for (const [name, answer] of [
    ["a gateway error page", [502, "<html>bad gateway</html>"]],
    ["a gateway error in JSON", [504, { message: "upstream timed out" }]],
    ["an unexplained server error", [500, { error_code: "internal_error" }]],
    ["a cut-off result", [200, '{"result":{"transaction_id":"tx-1","ou']],
    ["an empty result", [200, {}]],
    ["a redirect", [307, "", { Location: "http://127.0.0.1:1/" }]],
  ])
    it(`gives the key and halts after ${name}`, async () => {
      const sent = api(answer);
      const e = await failure(run("check_eu_vat", vat));
      assert.equal(e.name, "HaltedError", e.message);
      assert.match(e.message, /may still have completed and been charged/);
      assert.match(e.message, collects);
      assert.equal(`${keyIn(e)}-vat-validate`, sent[0].key);
    });

  it("gives the key and halts after a lost connection", async () => {
    nock("https://api.strale.io")
      .post("/v1/do")
      .query({ src: "zapier" })
      .replyWithError(
        Object.assign(new Error(`reset, sent Bearer ${KEY}`), {
          code: "ECONNRESET",
        })
      );
    const e = await failure(run("check_eu_vat", vat));
    assert.equal(e.name, "HaltedError");
    assert.match(e.message, /ECONNRESET.*may still have completed and been charged/);
    assert.ok(keyIn(e));
    assert.ok(!e.message.includes(KEY));
  });

  it("says nothing was charged when the request never left", async () => {
    nock("https://api.strale.io")
      .post("/v1/do")
      .query({ src: "zapier" })
      .replyWithError(
        Object.assign(new Error("refused"), { code: "ECONNREFUSED" })
      );
    const e = await failure(run("check_eu_vat", vat));
    assert.match(e.message, /Nothing was sent, so nothing was charged/);
  });

  it("collects the result with the key of the earlier run", async () => {
    const sent = api(collected("vat-validate"));
    assert.deepEqual(
      await run("check_eu_vat", { ...vat, idempotency_key: " k-1\n" }),
      jobs.check_eu_vat.sample
    );
    assert.equal(sent[0].key, "k-1-vat-validate");
    assert.deepEqual(sent[0].body.inputs, { vat_number: "EXAMPLE" });
  });

  for (const pasted of [
    "Idempotency Key: k-1",
    "idempotency_key=k-1",
    '"Idempotency Key: k-1"',
    "`k-1`",
    "k-1.",
    "(k-1)",
    "<k-1>",
    "[k-1]",
    "Key:k-1",
    "key: k-1",
    "(Idempotency Key: k-1)",
    "Idempotency Key: <k-1>",
  ])
    it(`reads the key in ${pasted}`, async () => {
      const sent = api(collected("vat-validate"));
      await run("check_eu_vat", { ...vat, idempotency_key: pasted });
      assert.equal(sent[0].key, "k-1-vat-validate");
    });

  for (const pasted of [
    "k 1",
    "my key k-1",
    "Idempotency Key:",
    "Idempotency Key k-1",
    '""',
    "()",
    "id:k-1",
    "k-1(copy)",
  ])
    it(`refuses ${pasted} without sending`, async () => {
      const e = await failure(
        run("check_eu_vat", { ...vat, idempotency_key: pasted })
      );
      assert.equal(e.name, "HaltedError");
      assert.match(
        e.message,
        /The Idempotency Key field must hold one key, without a label, spaces.*Nothing was sent/
      );
    });

  it("treats an empty key field as no key and refuses one that cannot be sent", async () => {
    const sent = api(done("vat-validate"));
    await run("check_eu_vat", { ...vat, idempotency_key: "" });
    assert.match(sent[0].key, /^[\w-]{20,}-vat-validate$/);
    const e = await failure(
      run("check_eu_vat", { ...vat, idempotency_key: "k\n1" })
    );
    assert.equal(e.name, "HaltedError");
    assert.match(e.message, /Nothing was sent/);
  });

  it("gives the key of a check that is already running, also to a new run", async () => {
    for (const given of [{}, { idempotency_key: "k-1" }]) {
      const sent = api(refused("request_in_progress", 409));
      const e = await failure(run("check_eu_vat", { ...vat, ...given }));
      assert.equal(e.name, "HaltedError");
      assert.match(e.message, /is still running/);
      assert.equal(`${keyIn(e)}-vat-validate`, sent[0].key);
    }
  });

  it("keeps the key when a repeated run meets another error", async () => {
    api(refused("rate_limited", 429));
    const limited = await failure(
      run("check_eu_vat", { ...vat, idempotency_key: "k-1" })
    );
    assert.equal(limited.name, "HaltedError");
    assert.match(limited.message, /earlier call may still have been charged/);
    assert.equal(keyIn(limited), "k-1");

    api(refused("idempotency_key_reused", 409));
    const reused = await failure(
      run("check_eu_vat", { ...vat, idempotency_key: "k-1" })
    );
    assert.match(reused.message, /with the original inputs/);
    assert.match(reused.message, /empty the Idempotency Key field/);
    assert.equal(keyIn(reused), "k-1");
  });

  // The API sends these when it never got as far as the earlier call, so they
  // have no transaction and do not say what became of it.
  for (const [code, status, details] of [
    ["execution_failed", 500],
    ["timeout_exceeded", 503, { postgres_code: "55P03" }],
  ])
    it(`keeps the key after ${code} without a transaction`, async () => {
      const again = { ...vat, idempotency_key: "k-1" };
      const body = { error_code: code, message: "Not run." };
      api([status, { ...body, details }]);
      const open = await failure(run("check_eu_vat", again));
      assert.equal(open.name, "HaltedError");
      assert.match(open.message, /earlier call may still have been charged/);
      assert.equal(keyIn(open), "k-1");

      api([status, { ...body, details: { transaction_id: "tx-1" } }]);
      const settled = await failure(run("check_eu_vat", again));
      assert.doesNotMatch(settled.message, /earlier call|k-1/);
    });

  it("gives the key of a slow check that is still running at the time limit", async () => {
    const realNow = Date.now;
    let now = realNow();
    // The clock passes the time limit once the check has been sent.
    nock("https://api.strale.io")
      .post("/v1/do")
      .query({ src: "zapier" })
      .reply(() => {
        now += 24_000;
        return [202, { result: { status: "executing", transaction_id: ID } }];
      });
    Date.now = () => now;
    let e;
    try {
      e = await failure(run("check_eu_vat", vat));
    } finally {
      Date.now = realNow;
    }
    assert.equal(e.name, "HaltedError");
    assert.match(e.message, /synthetic-transaction.*still running and is already paid for/);
    assert.match(e.message, collects);
    assert.ok(keyIn(e));
  });

  it("gives the key when the result of a slow check cannot be read", async () => {
    api([202, { result: { status: "executing", transaction_id: ID } }]);
    nock("https://api.strale.io")
      .get(`/v1/transactions/${ID}`)
      .query({ src: "zapier" })
      .reply(200, "[");
    const e = await failure(run("check_eu_vat", vat));
    assert.equal(e.name, "HaltedError");
    assert.match(e.message, /may still have completed and been charged/);
    assert.ok(keyIn(e));
  });

  for (const [name, answer] of [
    ["is refused", refused("rate_limited", 429)],
    ["fails", refused("execution_failed", 503)],
  ])
    it(`halts with the key when the second screening check ${name}`, async () => {
      // Zapier would replay a throttled or failed step with a new key and pay
      // for the first check again.
      const sent = api(done("sanctions-check"), answer);
      const e = await failure(run("screen_name", person));
      assert.equal(e.name, "HaltedError", e.message);
      assert.match(e.message, /earlier check of this run finished and was charged/);
      assert.deepEqual(
        sent.map((s) => s.key),
        [`${keyIn(e)}-sanctions-check`, `${keyIn(e)}-pep-check`]
      );
    });

  it("runs only the failed check anew when a screening is repeated", async () => {
    const sent = api(
      collected("sanctions-check"),
      failedReplay,
      done("pep-check")
    );
    const o = await run("screen_name", { ...person, idempotency_key: "k-1" });
    assert.equal(o.pep_match_count, 0);
    assert.deepEqual(
      sent.map((s) => s.key),
      ["k-1-sanctions-check", "k-1-pep-check", "k-1-pep-check-2"]
    );
  });

  it("collects the first screening check and runs the second one that never ran", async () => {
    const sent = api(collected("sanctions-check"), done("pep-check"));
    const o = await run("screen_name", { ...person, idempotency_key: "k-1" });
    assert.equal(o.sanctions_match_count, 0);
    assert.equal(o.pep_match_count, 0);
    assert.deepEqual(
      sent.map((s) => s.key),
      ["k-1-sanctions-check", "k-1-pep-check"]
    );
  });

  it("keeps the key of a repeated run that ends without a charge", async () => {
    const again = { ...vat, idempotency_key: "k-1" };
    api(failedReplay, [
      200,
      { result: { status: "failed", transaction_id: ID, output: null } },
    ]);
    const failed = await failure(run("check_eu_vat", again));
    assert.match(failed.message, /It was not charged\. Run this step again/);
    assert.equal(keyIn(failed), "k-1");

    api(...Array(10).fill(failedReplay));
    const always = await failure(run("check_eu_vat", again));
    assert.match(always.message, /To run it anew, empty the Idempotency Key field/);
    assert.equal(keyIn(always), "k-1");
  });

  it("gives the key when a completed check comes without its result", async () => {
    api([
      200,
      { result: { status: "completed", transaction_id: ID, output: null } },
    ]);
    const e = await failure(run("check_eu_vat", vat));
    assert.equal(e.name, "HaltedError");
    assert.match(e.message, /synthetic-transaction.*may still have completed and been charged/);
    assert.ok(keyIn(e));
  });

  it("trims the API key and refuses one that cannot be sent, without quoting it", async () => {
    const sent = api(done("vat-validate"));
    await run("check_eu_vat", vat, ` ${KEY}\n`);
    assert.equal(sent[0].auth, `Bearer ${KEY}`);
    const e = await failure(run("check_eu_vat", vat, "test-key\nplaceholder"));
    assert.equal(e.name, "ExpiredAuthError");
    assert.match(e.message, /cannot be sent\. Copy it again/);
    assert.ok(!e.message.includes("placeholder"));
  });

  it("takes the API key out of a message that quotes it", async () => {
    api([400, { error_code: "invalid_request", message: `Bad ${KEY}` }]);
    const e = await failure(run("check_eu_vat", vat));
    assert.ok(!e.message.includes(KEY), e.message);
  });

  it("offers the key field on every action, marked as optional", () => {
    for (const { operation } of Object.values(App.creates)) {
      const field = operation.inputFields.at(-1);
      assert.equal(field.key, "idempotency_key");
      assert.equal(field.required, false);
      assert.match(field.helpText, /90 days, or until you delete the transaction\./);
    }
  });
});
