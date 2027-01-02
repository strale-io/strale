import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { main, EXIT } from "../dist/main.js";

// Real connections to a local server; nothing reaches Strale.

// What the API answers to a repeated key. A test in apps/api keeps this file true.
const replayed = JSON.parse(readFileSync(new URL("../../../apps/api/src/lib/do/__fixtures__/replayed-call.json", import.meta.url), "utf8"));
const KEY = "sk_live_supersecret";
const RUN = ["run", "slow-thing", "--input", '{"a":1}', "--max-price-cents", "50"];
const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

async function api(t, answer, env = { STRALE_API_KEY: KEY }) {
  const calls = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      calls.push({ method: req.method, headers: req.headers, body });
      answer(req, res);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { calls, run: cli(env, `http://127.0.0.1:${server.address().port}`) };
}

function cli(env, origin) {
  return async (argv) => {
    const out = [];
    const err = [];
    let clock = 0;
    const code = await main(argv, {
      env,
      io: { stdout: (x) => out.push(x), stderr: (x) => err.push(x) },
      fetch: (url, init) => fetch(String(url).replace("https://api.strale.io", origin), init),
      sleep: async (ms) => { clock += ms; },
      now: () => clock,
    });
    assert.ok(!(out.join("") + err.join("")).includes(KEY), "the API key is not shown");
    return { code, result: out[0] && JSON.parse(out[0]), error: err[0] && JSON.parse(err[0]).error };
  };
}

const broken = {
  "an empty 200": (_q, res) => json(res, 200, {}),
  "a cut-off 200": (_q, res) => { res.writeHead(200, { "content-length": "500" }); res.write('{"result":{"transac'); setTimeout(() => res.destroy(), 20); },
  "a corrupt 200": (_q, res) => { res.writeHead(200); res.end('{"result":{"transac'); },
  "a gateway 502 in JSON": (_q, res) => json(res, 502, { message: "Bad gateway" }),
  "a gateway 504 page": (_q, res) => { res.writeHead(504); res.end("<html>504</html>"); },
  "an internal_error": (_q, res) => json(res, 500, { error_code: "internal_error", message: "Something went wrong" }),
  "a 502 that holds a result": (_q, res) => json(res, 502, { transaction_id: "t-1", status: "completed" }),
  "a dropped connection": (req) => req.socket.destroy(),
  "a redirect to a closed port": (_q, res) => { res.writeHead(307, { location: "http://127.0.0.1:1/" }); res.end(); },
  "a redirect to no address": (_q, res) => { res.writeHead(307, { location: "http:foo" }); res.end(); },
};

for (const [name, answer] of Object.entries(broken)) {
  test(`after ${name}, the error has the key and warns of a charge`, async (t) => {
    const { calls, run } = await api(t, answer);
    const { code, error } = await run(RUN);
    assert.notEqual(code, EXIT.OK);
    const key = calls[0].headers["idempotency-key"];
    assert.equal(error.details.idempotency_key, key);
    assert.match(error.message, /may still have completed and been charged\. Run the command again with the same inputs and this idempotency_key/);
    assert.equal(error.fix, `Run the same command again with '--idempotency-key ${key}'.`);
    assert.equal(error.retryable, false, "the same command without the key would pay again");
    assert.equal(calls.length, 1);
  });
}

test("a slow tool is paid for once and collected with the returned key", async (t) => {
  const charged = new Map();
  let done = false;
  const { run } = await api(t, (req, res) => {
    if (req.method === "GET") return json(res, 200, { id: "t-9", status: "executing" });
    const key = req.headers["idempotency-key"] ?? `none-${charged.size}`;
    if (charged.has(key) && !done) return json(res, 409, { error_code: "request_in_progress", message: "Retry with a new key." });
    charged.set(key, 1);
    return done ? json(res, 200, replayed.completed) : json(res, 202, { result: { transaction_id: "t-9", status: "executing" } });
  });
  const first = await run([...RUN, "--wait", "4"]);
  assert.equal(first.code, EXIT.API_ERROR);
  assert.match(first.error.message, /^Transaction t-9 was still 'executing' after 4 seconds and is already paid for\. Run the command again/);
  assert.equal(first.error.details.transaction_id, "t-9");
  const again = [...RUN, "--idempotency-key", first.error.details.idempotency_key];
  const second = await run(again);
  assert.equal(second.error.error_code, "request_in_progress");
  assert.match(second.error.message, /^The call with this idempotency_key is still running\./);
  assert.match(second.error.fix, /--idempotency-key/);
  done = true;
  assert.deepEqual((await run(again)).result.output, { valid: true });
  assert.equal(charged.size, 1);
});

for (const [name, lookup] of Object.entries({
  "a gateway error": (res) => json(res, 502, {}),
  "a rate limit": (res) => json(res, 429, { error_code: "rate_limited", message: "Slow down." }),
  "an empty body": (res) => { res.writeHead(200); res.end(); },
})) {
  test(`a look-up that ends in ${name} still gives the key`, async (t) => {
    const { calls, run } = await api(t, (req, res) => (req.method === "POST" ? json(res, 202, { result: { transaction_id: "t-9", status: "executing" } }) : lookup(res)));
    const { error } = await run([...RUN, "--wait", "2"]);
    assert.equal(error.details.idempotency_key, calls[0].headers["idempotency-key"]);
    assert.equal(error.details.transaction_id, "t-9");
    assert.match(error.message, /charge/);
    assert.equal(error.retryable, false);
  });
}

test("a new call that is already running gives the key", async (t) => {
  const { calls, run } = await api(t, (_q, res) => json(res, 409, { error_code: "request_in_progress", message: "Running.", details: { fix: "Retry with the same Idempotency-Key.", retryable: true } }));
  const { error } = await run(RUN);
  assert.equal(error.details.idempotency_key, calls[0].headers["idempotency-key"]);
  assert.match(error.message, /^The call with this idempotency_key is still running\./);
  assert.equal(error.retryable, false);
});

test("a retry that meets another error keeps the key, and a new call adds nothing", async (t) => {
  const { run } = await api(t, (_q, res) => json(res, 429, { error_code: "rate_limited", message: "Slow down." }));
  const { code, error } = await run([...RUN, "--idempotency-key", "k-1"]);
  assert.equal(code, EXIT.RATE_LIMITED);
  assert.match(error.message, /^Slow down\. The earlier call may still have been charged\. Once this is solved, run the command again/);
  assert.equal(error.details.idempotency_key, "k-1");
  assert.equal((await run(RUN)).error.message, "Slow down.");
});

// The API sends these when it never got as far as the earlier call, so they
// have no transaction and do not say what became of it.
const NOT_REACHED = {
  "a payment that could not be taken": [500, { error_code: "execution_failed", message: "Failed to process payment." }],
  "a busy wallet": [503, { error_code: "timeout_exceeded", message: "Wallet busy.", details: { postgres_code: "55P03" } }],
};
for (const [name, [status, body]] of Object.entries(NOT_REACHED)) {
  test(`a retry answered by ${name} keeps the key`, async (t) => {
    const { run } = await api(t, (_q, res) => json(res, status, body));
    const { error } = await run([...RUN, "--idempotency-key", "k-1"]);
    assert.ok(error.message.startsWith(`${body.message} The earlier call may still have been charged.`), error.message);
    assert.equal(error.details.idempotency_key, "k-1");
  });
}

test("a retry that ran and failed is settled", async (t) => {
  const { run } = await api(t, (_q, res) => json(res, 500, { error_code: "execution_failed", message: "You were not charged.", details: { transaction_id: "t-1" } }));
  const { error } = await run([...RUN, "--idempotency-key", "k-1"]);
  assert.equal(error.message, "You were not charged.");
  assert.deepEqual(error.details, { transaction_id: "t-1" });
});

test("the key of a failed call says that it was not charged", async (t) => {
  const { run } = await api(t, (_q, res) => json(res, 200, replayed.failed));
  const { code, error } = await run([...RUN, "--idempotency-key", "k-1"]);
  assert.equal(code, EXIT.API_ERROR);
  assert.equal(error.message, "The call with this idempotency_key failed and was not charged. To run it again, leave out '--idempotency-key'.");
  assert.deepEqual(error.details.result, replayed.failed.result);
});

test("a recorded failure is an error, also when the caller gave no key", async (t) => {
  // Something on the way can send a new call twice.
  const { run } = await api(t, (_q, res) => json(res, 200, replayed.failed));
  const { code, error } = await run(RUN);
  assert.equal(code, EXIT.API_ERROR);
  assert.equal(error.message, "The call with this idempotency_key failed and was not charged. To run it again, repeat the command.");
});

test("a call that never left says that nothing was charged", async () => {
  const run = cli({ STRALE_API_KEY: KEY }, "http://127.0.0.1:1");
  const { code, error } = await run(RUN);
  assert.equal(code, EXIT.NETWORK);
  assert.match(error.message, /Nothing was sent, so nothing was charged\.$/);
  assert.equal(error.retryable, true);
  const retry = (await run([...RUN, "--idempotency-key", "k-1"])).error;
  assert.match(retry.message, /An earlier call with this idempotency_key may still have been charged\./);
  assert.equal(retry.details.idempotency_key, "k-1");
});

test("a call that cannot cost anything never warns of a charge", async (t) => {
  const { run } = await api(t, (_q, res) => json(res, 502, {}));
  for (const argv of [[...RUN, "--dry-run"], ["run", "iban-validate", "--max-price-cents", "0"]]) {
    const { error } = await run(argv);
    assert.match(error.message, /Nothing was charged\. Try again\.$/);
    assert.equal(error.details, undefined);
  }
});

test("a key with a trailing line break works, and one that cannot be sent is refused unquoted", async (t) => {
  const answer = (_q, res) => json(res, 200, { result: { transaction_id: "t-1", status: "completed", output: {} } });
  const good = await api(t, answer, { STRALE_API_KEY: `${KEY}\n` });
  assert.equal((await good.run(RUN)).code, EXIT.OK);
  assert.equal(good.calls[0].headers.authorization, `Bearer ${KEY}`);
  const bad = await api(t, answer, { STRALE_API_KEY: `${KEY.slice(0, 8)}\n${KEY.slice(8)}` });
  for (const argv of [RUN, ["balance"]]) {
    const { code, error } = await bad.run(argv);
    assert.equal(code, EXIT.AUTH);
    assert.match(error.message, /line break or another character that cannot be sent/);
    assert.ok(!JSON.stringify(error).includes("supersecret"));
  }
  assert.equal(bad.calls.length, 0);
});

test("a blank or damaged idempotency key is refused before anything is sent", async (t) => {
  const { calls, run } = await api(t, (_q, res) => json(res, 200, {}));
  for (const key of ["  ", "k\n1", "kö"]) {
    const { code, error } = await run([...RUN, "--idempotency-key", key]);
    assert.equal(code, EXIT.USAGE);
    assert.match(error.fix, /leave out '--idempotency-key' for a new call/);
  }
  assert.equal(calls.length, 0);
});

test("only a tool whose posts are not kept says so", async (t) => {
  const answers = [
    (_q, res) => json(res, 502, { message: "Bad gateway" }),
    (_q, res) => json(res, 409, { error_code: "request_in_progress", message: "Still running." }),
    (_q, res) => json(res, 200, { result: { transaction_id: "t-9", status: "executing" }, id: "t-9", status: "executing" }),
  ];
  for (const answer of answers) {
    const { run } = await api(t, answer);
    const posts = await run(RUN.map((a) => (a === "slow-thing" ? "hacker-news-search" : a)));
    assert.match(posts.error.message, /without a second charge\. Exception: the posts this tool returns are sent once and not kept/);
    assert.doesNotMatch((await run(RUN)).error.message, /posts/);
  }
});
