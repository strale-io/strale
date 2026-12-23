// Real connections to a local server that breaks its answers; nothing reaches Strale.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { StraleFallbackTool } from "../src/index.js";

// What the API answers to a repeated key. A test in apps/api keeps this file true.
const replayed = JSON.parse(readFileSync(new URL("../../../apps/api/src/lib/do/__fixtures__/replayed-call.json", import.meta.url), "utf8"));
const KEY = "sk_live_supersecret";
const TASK = "validate VAT number SE1";
interface Call { headers: IncomingMessage["headers"]; body: Record<string, unknown> }
type Answer = (res: ServerResponse, call: Call) => void;

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

async function api(t: TestContext, answer: Answer, capabilitySlug?: string) {
  const calls: Call[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d)).on("end", () => {
      const call = { headers: req.headers, body: JSON.parse(raw) as Record<string, unknown> };
      calls.push(call);
      answer(res, call);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const tool = new StraleFallbackTool({ apiKey: `${KEY}\n`, capabilitySlug, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  const run = async (input: string) => {
    const out = await tool.invoke(input) as string;
    assert.ok(!out.includes(KEY), "the API key is not shown");
    return JSON.parse(out) as Record<string, unknown>;
  };
  return { calls, run };
}

const broken: Record<string, Answer> = {
  "a gateway 502": (res) => json(res, 502, { message: "Bad gateway" }),
  "a cut-off 200": (res) => { res.writeHead(200, { "content-length": "500" }); res.write('{"result":{'); setTimeout(() => res.destroy(), 20); },
  "a dropped connection": (res) => res.destroy(),
};

for (const [name, answer] of Object.entries(broken)) {
  test(`after ${name}, the agent gets the key and collects the result with it`, async (t) => {
    let fail = true;
    const { calls, run } = await api(t, (res, call) => fail ? answer(res, call) : json(res, 200, replayed.completed));
    const lost = await run(`${TASK} \n`);
    assert.equal(lost.error, true);
    assert.equal(lost.idempotency_key, calls[0]!.headers["idempotency-key"]);
    assert.match(String(lost.message), /may still have completed and been charged/);
    fail = false;
    assert.deepEqual((await run(`${TASK}\nidempotency_key: ${lost.idempotency_key}`)).output, { valid: true });
    assert.equal(calls[1]!.headers["idempotency-key"], lost.idempotency_key);
    assert.deepEqual(calls[1]!.body, calls[0]!.body, "the repeat sends the same inputs");
  });
}

test("a fixed tool sends the text without the key line", async (t) => {
  const { calls, run } = await api(t, (res) => json(res, 200, { result: { transaction_id: "t-1", status: "completed", output: {} } }), "vat-validate");
  await run(`${TASK}\nidempotency_key: k-1`);
  assert.deepEqual(calls[0]!.body.inputs, { task: TASK });
  assert.equal(calls[0]!.headers["idempotency-key"], "k-1");
});

test("an error that settles the call has no key", async (t) => {
  const { run } = await api(t, (res) => json(res, 402, { error_code: "insufficient_balance", message: "Top up." }));
  const out = await run(TASK);
  assert.equal(out.error_code, "insufficient_balance");
  assert.equal(out.idempotency_key, undefined);
});

test("a repeated call that never reached the earlier one keeps the key", async (t) => {
  const { run } = await api(t, (res) => json(res, 503, { error_code: "timeout_exceeded", message: "Wallet busy.", details: { postgres_code: "55P03" } }));
  const out = await run(`${TASK}\nidempotency_key: k-1`);
  assert.match(String(out.message), /^Wallet busy\. The earlier call may still have been charged\./);
  assert.equal(out.idempotency_key, "k-1");
});
