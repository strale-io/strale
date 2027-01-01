// Real connections to a local server that breaks its answers; nothing reaches Strale.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { straleExecute, straleSearch, type StraleToolsOptions } from "../src/index.js";

// What the API answers to a repeated key. A test in apps/api keeps this file true.
const replayed = JSON.parse(readFileSync(new URL("../../../apps/api/src/lib/do/__fixtures__/replayed-call.json", import.meta.url), "utf8"));
const KEY = "sk_live_supersecret";
const CALL = { slug: "vat-validate", inputs: { vat_number: "SE1" } };
type Out = Record<string, unknown>;
type Answer = (req: IncomingMessage, res: ServerResponse) => void;

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const redirect = (location: string): Answer => (_q, res) => { res.writeHead(307, { location }); res.end(); };

async function api(t: TestContext, answer: Answer, options: StraleToolsOptions = {}) {
  const calls: IncomingMessage[] = [];
  const server = createServer((req, res) => {
    req.resume().on("end", () => { calls.push(req); answer(req, res); });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { calls, run: runner({ apiKey: KEY, baseUrl, ...options }) };
}

/** Runs the tool; a thrown error comes back as `{ thrown }` with its text as the message. */
function runner(options: StraleToolsOptions) {
  const execute = straleExecute(options).execute! as (input: unknown, ctx: unknown) => Promise<Out>;
  return async (input: Out, abortSignal?: AbortSignal): Promise<Out> => {
    const out = await execute(input, { toolCallId: "t", messages: [], abortSignal }).catch((err: Error) => ({
      thrown: err, message: err.message, idempotency_key: (err as { idempotency_key?: string }).idempotency_key,
    }));
    assert.ok(!JSON.stringify(out).includes(KEY), "the API key is not shown");
    return out as Out;
  };
}

const broken: Record<string, Answer> = {
  "an empty 200": (_q, res) => json(res, 200, {}),
  "a cut-off 200": (_q, res) => { res.writeHead(200, { "content-length": "500" }); res.write('{"result":{'); setTimeout(() => res.destroy(), 20); },
  "a corrupt 200": (_q, res) => { res.writeHead(200); res.end('{"result":{"transac'); },
  "a gateway 502 in JSON": (_q, res) => json(res, 502, { message: "Bad gateway" }),
  "a gateway 504 page": (_q, res) => { res.writeHead(504); res.end("<html>504</html>"); },
  "an internal_error": (_q, res) => json(res, 500, { error_code: "internal_error", message: "Something went wrong" }),
  "a 502 that holds a result": (_q, res) => json(res, 502, { transaction_id: "t-1", status: "completed" }),
  "a dropped connection": (req) => req.socket.destroy(),
  "a redirect to a closed port": redirect("http://127.0.0.1:1/"),
  "a redirect to no address": redirect("http:foo"),
};

for (const [name, answer] of Object.entries(broken)) {
  test(`after ${name}, the caller gets the key and is told of a possible charge`, async (t) => {
    const { calls, run } = await api(t, answer);
    for (const input of [CALL, { ...CALL, type: "solution" }]) {
      calls.length = 0;
      const out = await run(input);
      assert.notEqual(out.ok, true);
      assert.equal(out.idempotency_key, calls[0]!.headers["idempotency-key"]);
      assert.match(String(out.message), /may still have completed and been charged\. Call strale_execute again with the same inputs and this idempotency_key/);
      if (out.thrown) assert.ok(String(out.message).endsWith(`idempotency_key: ${out.idempotency_key}`));
      assert.equal(calls.length, 1);
    }
  });
}

test("a bundle that was stopped does not read as a success when it is collected by key", async (t) => {
  const { run } = await api(t, (_q, res) => json(res, 200, replayed.bundle_stopped));
  const out = await run({ ...CALL, type: "solution", idempotency_key: "k-1" });
  assert.equal(out.ok, false);
  assert.deepEqual(out.gated, replayed.bundle_stopped.result.gated);
  assert.equal(out.price_cents, 0);
});

test("a timed-out or cancelled call gives the key and keeps the error name", async (t) => {
  const { calls, run } = await api(t, () => {}, { timeoutMs: 200 });
  const slow = await run(CALL);
  assert.equal((slow.thrown as Error).name, "TimeoutError");
  assert.match(String(slow.message), /^No answer within 0\.2 seconds\. The call may still have completed/);
  const patient = await api(t, () => {});
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 200);
  const cancelled = await patient.run(CALL, stop.signal);
  assert.equal((cancelled.thrown as Error).name, "AbortError");
  assert.equal(cancelled.idempotency_key, patient.calls[0]!.headers["idempotency-key"]);
  assert.equal(slow.idempotency_key, calls[0]!.headers["idempotency-key"]);
});

test("a slow tool is paid for once and collected with the returned key", async (t) => {
  const charged = new Set<unknown>();
  let done = false;
  const { run } = await api(t, (req, res) => {
    const key = req.headers["idempotency-key"] ?? `none-${charged.size}`;
    if (charged.has(key) && !done) return json(res, 409, { error_code: "request_in_progress", message: "Use a new key." });
    charged.add(key);
    return done ? json(res, 200, replayed.completed) : json(res, 202, { result: { transaction_id: "t-9", status: "executing" } });
  });
  const first = await run(CALL);
  assert.equal(first.status, "executing");
  assert.match(String(first.note), /^The call is still running and is already paid for\. Call strale_execute again/);
  const again = { ...CALL, idempotency_key: first.idempotency_key };
  const second = await run(again);
  assert.match(String(second.message), /^The call with this idempotency_key is still running\. Call strale_execute again/);
  assert.equal(second.idempotency_key, first.idempotency_key);
  done = true;
  assert.deepEqual((await run(again)).output, { valid: true });
  assert.equal(charged.size, 1);
});

test("a new call that is already running gives the key", async (t) => {
  const { calls, run } = await api(t, (_q, res) => json(res, 409, { error_code: "request_in_progress", message: "Running.", details: { fix: "Retry with the same Idempotency-Key." } }));
  const out = await run(CALL);
  assert.equal(out.idempotency_key, calls[0]!.headers["idempotency-key"]);
  assert.match(String(out.message), /^The call with this idempotency_key is still running\./);
  assert.equal(out.fix, undefined);
});

test("a retry that meets another error keeps the key, and a new call adds nothing", async (t) => {
  const { run } = await api(t, (_q, res) => json(res, 429, { error_code: "rate_limited", message: "Slow down." }));
  const retry = await run({ ...CALL, idempotency_key: "k-1" });
  assert.match(String(retry.message), /^Slow down\. The earlier call may still have been charged\./);
  assert.equal(retry.idempotency_key, "k-1");
  const fresh = await run(CALL);
  assert.equal(fresh.message, "Slow down.");
  assert.equal(fresh.idempotency_key, undefined);
});

// The API sends these when it never got as far as the earlier call, so they
// have no transaction and do not say what became of it.
const NOT_REACHED : Record<string, [number, Record<string, unknown>]> = {
  "a payment that could not be taken": [500, { error_code: "execution_failed", message: "Failed to process payment." }],
  "a busy wallet": [503, { error_code: "timeout_exceeded", message: "Wallet busy.", details: { postgres_code: "55P03" } }],
};
for (const [name, [status, body]] of Object.entries(NOT_REACHED)) {
  test(`a retry answered by ${name} keeps the key`, async (t) => {
    const { run } = await api(t, (_q, res) => json(res, status, body));
    const out = await run({ ...CALL, idempotency_key: "k-1" });
    assert.ok(String(out.message).startsWith(`${body.message} The earlier call may still have been charged.`), String(out.message));
    assert.equal(out.idempotency_key, "k-1");
  });
}

test("a retry that ran and failed is settled", async (t) => {
  const { run } = await api(t, (_q, res) => json(res, 500, { error_code: "execution_failed", message: "You were not charged.", details: { transaction_id: "t-1" } }));
  const out = await run({ ...CALL, idempotency_key: "k-1" });
  assert.equal(out.message, "You were not charged.");
  assert.equal(out.idempotency_key, undefined);
});

test("the key of a failed call says that it was not charged", async (t) => {
  const { run } = await api(t, (_q, res) => json(res, 200, replayed.failed));
  const out = await run({ ...CALL, idempotency_key: "k-1" });
  assert.equal(out.ok, false);
  assert.match(String(out.message), /failed and was not charged/);
});

test("a call that never left says that nothing was charged", async () => {
  const run = runner({ apiKey: KEY, baseUrl: "http://127.0.0.1:1" });
  const out = await run(CALL);
  assert.match(String(out.message), /Nothing was sent, so nothing was charged\.$/);
  assert.equal(out.idempotency_key, undefined);
  const retry = await run({ ...CALL, idempotency_key: "k-1" });
  assert.match(String(retry.message), /An earlier call with this idempotency_key may still have been charged\..* idempotency_key: k-1$/);
});

test("a call without an API key never warns of a charge", async (t) => {
  for (const answer of [broken["a gateway 504 page"]!, broken["a dropped connection"]!]) {
    const { run } = await api(t, answer, { apiKey: "" });
    const out = await run(CALL);
    assert.match(String(out.message), /Nothing was charged\. Try again\.$/);
    assert.equal(out.idempotency_key, undefined);
  }
});

test("a key with a trailing line break works, and one that cannot be sent is refused unquoted", async (t) => {
  const { calls, run } = await api(t, (_q, res) => json(res, 200, { result: { transaction_id: "t-1", status: "completed", output: {} } }), { apiKey: `${KEY}\n` });
  assert.equal((await run(CALL)).ok, true);
  assert.equal(calls[0]!.headers.authorization, `Bearer ${KEY}`);
  for (const tool of [straleExecute, straleSearch]) {
    assert.throws(() => tool({ apiKey: "sk_live\nsupersecret" }), (e: Error) => /cannot be sent/.test(e.message) && !e.message.includes("supersecret"));
  }
});

test("a blank or damaged idempotency key is refused before anything is sent", async (t) => {
  const { calls, run } = await api(t, (_q, res) => json(res, 200, {}));
  for (const idempotency_key of ["", "  ", "k\n1"]) {
    assert.match(String((await run({ ...CALL, idempotency_key })).message), /Nothing was sent\. For a new call, leave idempotency_key out\./);
  }
  assert.equal(calls.length, 0);
});

test("an error that repeats the request headers is shown without the key", async (t) => {
  const { run } = await api(t, (req, res) => {
    const sent = `Bad header ${req.headers.authorization}`;
    json(res, 401, { error_code: "unauthorized", message: sent, details: { fix: sent, seen: [sent] } });
  });
  // `run` checks that the key is nowhere in the answer.
  assert.match(String((await run(CALL)).message), /^Bad header Bearer \[API key\]/);
});

test("only a tool whose posts are not kept says so", async (t) => {
  const answers: Answer[] = [
    (_q, res) => json(res, 502, { message: "Bad gateway" }),
    (req) => req.socket.destroy(),
    (_q, res) => json(res, 409, { error_code: "request_in_progress", message: "Still running." }),
    (_q, res) => json(res, 202, { result: { transaction_id: "t-9", status: "executing" }, meta: {} }),
  ];
  for (const answer of answers) {
    const { run } = await api(t, answer);
    const said = async (slug: string) => { const out = await run({ ...CALL, slug }); return String(out.message ?? out.note); };
    assert.match(await said("hacker-news-search"), /without a second charge\. Exception: the posts this tool returns are sent once and not kept/);
    assert.doesNotMatch(await said("vat-validate"), /posts/);
  }
});
