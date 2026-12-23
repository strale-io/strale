// The live loader against a local API with the real wire shapes (test/mock-api.ts).
process.env.STRALE_OPS_INTERVAL_MS = "0";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { RETRY, loadLive, getJson, retryAfterMs } from "../src/lib/load-live.ts";
import { startMockApi } from "./mock-api.ts";

test("loadLive reads every endpoint the site needs and keys them by slug", async () => {
  const { server, base, requests } = await startMockApi();
  try {
    const d = await loadLive(base);
    assert.ok(d.capabilities.length > 10);
    assert.equal(d.solutions[0].slug, "fixture-company-check");
    assert.deepEqual(d.solutions[0].detail?.example_input, { company_number: "00445790" });
    assert.equal(d.solutions[0].detail?.steps.length, 3);
    assert.equal(d.x402.network, "base");
    assert.equal(d.trust.size, d.capabilities.length);
    assert.equal(d.limitations.size, d.capabilities.length);
    assert.match(d.limitations.get("uk-company-data")![0].title!, /uk-company-data/);
    assert.equal(d.solutionLimitations.get("fixture-company-check")![0].step, "sanctions-check");
    for (const p of ["/v1/platform/facts", "/v1/capabilities", "/v1/solutions", "/x402/catalog", "/v1/public/ops/trust/capabilities/batch"]) assert.ok(requests.includes(p), p);
  } finally {
    server.close();
  }
});

test("a missing endpoint fails the build with the URL in the message", async () => {
  const { server, base } = await startMockApi();
  try {
    await assert.rejects(getJson(base, "/v1/nope"), /could not read .*\/v1\/nope: .*404/);
  } finally {
    server.close();
  }
});

/** A server that gives each request the next answer in the list, and then the last one for ever. */
async function withAnswers(answers: { status: number; headers?: Record<string, string>; body?: string; drop?: boolean }[], run: (base: string, times: number[]) => Promise<void>) {
  const times: number[] = [];
  const server = createServer((req, res) => {
    const a = answers[Math.min(times.length, answers.length - 1)];
    times.push(Date.now());
    if (a.drop) return void req.socket.destroy();
    res.writeHead(a.status, { "content-type": "application/json", ...a.headers });
    res.end(a.body ?? '{"ok":true}');
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await run(`http://127.0.0.1:${(server.address() as { port: number }).port}`, times);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const FAST = { firstMs: 5, maxMs: 20, budgetMs: 5_000 };

test("an API restart is waited out: 502, 503, a dropped connection, a cut-off body and Railway's fallback 404, then the answer", async () => {
  const bad = [{ status: 502 }, { status: 503 }, { status: 0, drop: true }, { status: 200, body: '{"ok":' }, { status: 404, headers: { "x-railway-fallback": "true" } }];
  await withAnswers([...bad, { status: 200 }], async (base, times) => {
    assert.deepEqual(await getJson(base, "/x", FAST), { ok: true });
    assert.equal(times.length, bad.length + 1);
  });
});

test("the built-in patience covers a restart of more than two minutes and ends well inside Pages' 20-minute build limit", () => {
  let waited = 0;
  for (let i = 0; ; i++) {
    const wait = Math.min(RETRY.firstMs * 2 ** i, RETRY.maxMs);
    if (waited + wait > RETRY.budgetMs) break;
    waited += wait;
  }
  assert.ok(waited > 120_000, `waits ${waited} ms`);
  assert.ok(RETRY.budgetMs + 30_000 < 10 * 60_000);
});

test("Retry-After sets the wait, in both of its forms, and is bounded", async () => {
  await withAnswers([{ status: 429, headers: { "retry-after": "1" } }, { status: 200 }], async (base, times) => {
    await getJson(base, "/x", FAST);
    assert.ok(times[1] - times[0] >= 950, `waited ${times[1] - times[0]} ms`);
  });
  const now = Date.parse("2026-12-23T12:00:00Z");
  assert.equal(retryAfterMs("5", now), 5_000);
  assert.equal(retryAfterMs("Wed, 23 Dec 2026 12:00:07 GMT", now), 7_000);
  assert.equal(retryAfterMs("Wed, 23 Dec 2026 11:00:00 GMT", now), 0);
  assert.equal(retryAfterMs("86400", now), 90_000);
  for (const h of [null, "", "soon"]) assert.equal(retryAfterMs(h, now), null);
});

test("an API that stays down fails the build once the budget is used, and a real 404 fails at once", async () => {
  await withAnswers([{ status: 503 }], async (base, times) => {
    await assert.rejects(getJson(base, "/x", { firstMs: 5, maxMs: 20, budgetMs: 120 }), (e: Error & { status?: number }) => /could not read .*\/x: .*503, after \d+ tries/.test(e.message) && e.status === 503);
    assert.ok(times.length >= 3 && times.length < 30, `${times.length} tries`);
  });
  await withAnswers([{ status: 404 }], async (base, times) => {
    await assert.rejects(getJson(base, "/x", FAST), (e: Error & { status?: number }) => e.status === 404);
    assert.equal(times.length, 1);
  });
  // A caller reads 404 as "this item has none", so the platform's own 404 must not look like one.
  await withAnswers([{ status: 404, headers: { "x-railway-fallback": "true" } }], async (base) => {
    await assert.rejects(getJson(base, "/x", { ...FAST, budgetMs: 30 }), (e: Error & { status?: number }) => e.status === 503);
  });
});

test("an empty tool, bundle or x402 list fails the build", async () => {
  for (const [path, body] of [["/v1/capabilities", '{"capabilities":[]}'], ["/v1/solutions", '{"solutions":[]}'], ["/x402/catalog", '{"capabilities":[]}']]) {
    const { server, base } = await startMockApi();
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => (String(url) === base + path ? new Response(body) : real(url, init))) as typeof fetch;
    try {
      await assert.rejects(loadLive(base), /refusing to build/, path);
    } finally {
      globalThis.fetch = real;
      server.close();
    }
  }
});
