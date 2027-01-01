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
const PAID = "3f2b8c1e-5d47-4a90-b1c6-7e0d92a4f538";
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
  await run(`${TASK}\nidempotency_key: ${PAID}`);
  assert.deepEqual(calls[0]!.body.inputs, { task: TASK });
  assert.equal(calls[0]!.headers["idempotency-key"], PAID);
});

test("an error that settles the call has no key", async (t) => {
  const { run } = await api(t, (res) => json(res, 402, { error_code: "insufficient_balance", message: "Top up." }));
  const out = await run(TASK);
  assert.equal(out.error_code, "insufficient_balance");
  assert.equal(out.idempotency_key, undefined);
});

test("a repeated call that never reached the earlier one keeps the key", async (t) => {
  const { run } = await api(t, (res) => json(res, 503, { error_code: "timeout_exceeded", message: "Wallet busy.", details: { postgres_code: "55P03" } }));
  const out = await run(`${TASK}\nidempotency_key: ${PAID}`);
  assert.match(String(out.message), /^Wallet busy\. The earlier call may still have been charged\./);
  assert.equal(out.idempotency_key, PAID);
});

/** Charges once for each new key, like the API. */
async function shop(t: TestContext) {
  const paid = new Map<unknown, string>();
  const { calls, run } = await api(t, (res, call) => {
    const key = call.headers["idempotency-key"];
    const body = JSON.stringify(call.body);
    if (paid.has(key) && paid.get(key) !== body) return json(res, 409, { error_code: "idempotency_key_reused", message: "Other inputs." });
    paid.set(key, body);
    // The answer to the first call is lost.
    return calls.length === 1 ? json(res, 502, { message: "Bad gateway" }) : json(res, 200, replayed.completed);
  });
  return { calls, run, charges: () => paid.size };
}

const readable: Record<string, (key: string) => string> = {
  "as in the description": (k) => `\nidempotency_key: ${k}`,
  "the key in double quotes": (k) => `\nidempotency_key: "${k}"`,
  "the key in single quotes": (k) => `\nidempotency_key: '${k}'`,
  "the key in backticks": (k) => `\nidempotency_key: \`${k}\``,
  "the key in angle brackets": (k) => `\nidempotency_key: <${k}>`,
  "a full stop after the key": (k) => `\nidempotency_key: ${k}.`,
  "the line in double quotes": (k) => `\n"idempotency_key: ${k}"`,
  "the line in single quotes": (k) => `\n'idempotency_key: ${k}'`,
  "the line in backticks": (k) => `\n\`idempotency_key: ${k}\``,
  "the line in angle brackets": (k) => `\n<idempotency_key: ${k}>`,
  "an equals sign": (k) => `\nidempotency_key=${k}`,
  "as in JSON": (k) => `\n"idempotency_key": "${k}"`,
  "as in JSON, with a comma": (k) => `\n"idempotency_key": "${k}",`,
  "a capital letter": (k) => `\nIdempotency_key: ${k}`,
  "words": (k) => `\nIdempotency Key: ${k}`,
  "the header name": (k) => `\nIdempotency-Key: ${k}`,
  "bold": (k) => `\n**idempotency_key:** ${k}`,
  "a list item": (k) => `\n- idempotency_key: ${k}`,
  "the key in capitals": (k) => `\nidempotency_key: ${k.toUpperCase()}`,
  "the key on the next line": (k) => `\nidempotency_key:\n${k}\n`,
  "the line twice": (k) => `\nidempotency_key: ${k}\nidempotency_key: ${k}`,
};

for (const [name, line] of Object.entries(readable)) {
  test(`a repeat is charged once, with the key line written with ${name}`, async (t) => {
    const { calls, run, charges } = await shop(t);
    const key = String((await run(TASK)).idempotency_key);
    assert.deepEqual((await run(TASK + line(key))).output, { valid: true });
    assert.equal(charges(), 1);
    assert.deepEqual(calls[1]!.body, calls[0]!.body);
  });
}

const unreadable: Record<string, (key: string) => string> = {
  "the same line as the task": (k) => ` idempotency_key: ${k}`,
  "the key alone": (k) => `\n${k}`,
  "the key alone, in backticks": (k) => `\n\`${k}\``,
  "an escaped underscore": (k) => `\nidempotency\\_key: ${k}`,
  "non-breaking hyphens in the key": (k) => `\nidempotency_key: ${k.replaceAll("-", "\u2011")}`,
  "a non-breaking hyphen in the label": (k) => `\nidempotency\u2011key: ${k}`,
  "en dashes in the key, alone": (k) => `\n${k.replaceAll("-", "\u2013")}`,
  "the label idempotency": (k) => `\nidempotency: ${k}`,
  "the label idempotent_key": (k) => `\nidempotent_key: ${k}`,
  "the label idempotency_id": (k) => `\nidempotency_id: ${k}`,
  "the label key": (k) => `\nkey: ${k}`,
  "the label key without a separator": (k) => `\nkey ${k}`,
  "another label": (k) => `\nretry of ${k}`,
  "a cut-off key alone": (k) => `\n${k.slice(0, -1)}`,
  "the label key on the line of the task": (k) => ` (key: ${k})`,
  "no separator": (k) => `\nidempotency_key ${k}`,
  "a cut-off key": (k) => `\nidempotency_key: ${k.slice(0, -1)}`,
  "a key that is not ours": () => "\nidempotency_key: k-1",
  "the placeholder": () => "\nidempotency_key: <key>",
  "no key": () => "\nidempotency key:",
  "text after the key": (k) => `\nidempotency_key: ${k}\nThank you`,
  "two different keys": (k) => `\nidempotency_key: ${PAID}\nidempotency_key: ${k}`,
  "a JSON object": (k) => `\n{"idempotency_key": "${k}"}`,
};

for (const [name, line] of Object.entries(unreadable)) {
  test(`a repeat that cannot be read is not sent: ${name}`, async (t) => {
    const { calls, run, charges } = await shop(t);
    const out = await run(TASK + line(String((await run(TASK)).idempotency_key)));
    assert.equal(out.error_code, "invalid_request");
    assert.match(String(out.message), /Nothing was sent, so nothing was charged/);
    assert.equal(calls.length, 1);
    assert.equal(charges(), 1);
  });
}

test("the description shows the line as it is to be written, and its example key is refused", async (t) => {
  const { calls, run } = await shop(t);
  const { description } = new StraleFallbackTool({ apiKey: KEY });
  const line = description.split("\n").at(-1)!;
  assert.match(line, /^idempotency_key: [0-9a-f-]{36}$/);
  assert.equal((await run(`${TASK}\n${line}`)).error_code, "invalid_request");
  assert.equal(calls.length, 0);
});

test("a new task that only mentions the words is told how to be sent, and can be collected", async (t) => {
  const { calls, run, charges } = await shop(t);
  const task = "find the page that explains what an idempotency key is for in payments";
  const refused = await run(task);
  assert.equal(calls.length, 0);
  const wayOut = String(refused.message).split("\n").at(-1)!;
  assert.equal(wayOut, "idempotency_key: none");
  const lost = await run(`${task}\n${wayOut}`);
  assert.equal(calls[0]!.body.task, task);
  // "Exactly the same text again" may include the line that let it through.
  for (const again of [task, `${task}\n${wayOut}`]) {
    assert.deepEqual((await run(`${again}\nidempotency_key: ${lost.idempotency_key}`)).output, { valid: true });
  }
  assert.equal(charges(), 1);
});

test("nothing is cut from the task's own line", async (t) => {
  const { calls, run } = await shop(t);
  for (const task of ["explain the setting Idempotency-Key: none", `explain the header Idempotency-Key: ${PAID}`]) {
    assert.equal((await run(task)).error_code, "invalid_request");
    assert.equal(calls.length, 0);
  }
  const task = "explain the setting Idempotency-Key: none";
  await run(`${task}\nidempotency_key: none`);
  assert.equal(calls[0]!.body.task, task);
});

test("a key without its task is not sent", async (t) => {
  const { calls, run } = await shop(t);
  for (const input of [PAID, `key: ${PAID}`, `retry: ${PAID}`, `idempotency_key: ${PAID}`]) {
    assert.equal((await run(input)).error_code, "invalid_request", input);
  }
  assert.equal(calls.length, 0);
});

test("a task that ends with an identifier or a link is sent as it is", async (t) => {
  const { calls, run } = await shop(t);
  const tasks = [
    `look up order ${PAID}`,
    `read https://example.com/orders/${PAID}`,
    `read this page and list its prices:\nhttps://example.com/orders/${PAID}`,
    "find the key figures of the company\nSE556703748501",
  ];
  for (const task of tasks) await run(task);
  assert.deepEqual(calls.map((c) => c.body.task), tasks);
});

test("a long text takes no noticeable time to read", async (t) => {
  const { run } = await shop(t);
  // Far above what it takes (some milliseconds) and far below a time that grows with the square of the length.
  for (const gap of [" ", "\n", "\"", "- "]) {
    const start = performance.now();
    await run(`read this${gap.repeat(100_000)}and that`);
    await run(`read this\nidempotency_key:${gap.repeat(100_000)}and that`);
    assert.ok(performance.now() - start < 3_000, JSON.stringify(gap));
  }
});

test("the key that straleio makes without a global crypto is read too", async (t) => {
  const { calls, run } = await shop(t);
  await run(`${TASK}\nidempotency_key: mjj1k2x9-4fzyo82mvy-0a1b2c3d4e`);
  assert.equal(calls[0]!.headers["idempotency-key"], "mjj1k2x9-4fzyo82mvy-0a1b2c3d4e");
});

test("an error that repeats the request headers is shown without the key", async (t) => {
  const { run } = await api(t, (res, call) => json(res, 401, { error_code: "unauthorized", message: `Bad header ${call.headers.authorization}` }));
  // `run` checks that the key is nowhere in the answer.
  assert.equal((await run(TASK)).message, "Bad header Bearer [API key]");
});

test("a fixed tool whose posts are not kept says so, and no other", async (t) => {
  for (const [slug, says] of [["hacker-news-search", true], ["vat-validate", false], [undefined, false]] as const) {
    const { run } = await api(t, (res) => json(res, 502, { message: "Bad gateway" }), slug);
    assert.equal(/Exception: the posts this tool returns are sent once and not kept/.test(String((await run(TASK)).message)), says, slug);
  }
});
