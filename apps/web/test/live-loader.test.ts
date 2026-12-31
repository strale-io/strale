// The live loader against a local API with the real wire shapes (test/mock-api.ts).
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { startMockApi } from "./mock-api.ts";

// Static imports run before any statement, so the loader is imported here, after its pacing is switched off.
process.env.STRALE_OPS_INTERVAL_MS = "0";
const { RETRY, countsAgree, loadLive, getJson, retryAfterMs } = await import("../src/lib/load-live.ts");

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

/**
 * Runs getJson with its built-in policy on a fake clock. Returns the second at which each request
 * was made, and what came of it. The clock moves a second at a time until getJson is done.
 */
async function onFakeClock(answer: (n: number) => Response): Promise<{ at: number[]; error: Error | null }> {
  const at: number[] = [];
  const real = globalThis.fetch;
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  globalThis.fetch = (async () => answer(at.push(Date.now() / 1000))) as typeof fetch;
  const outcome: { error: Error | null }[] = [];
  try {
    getJson("http://api.invalid", "/x").then(() => outcome.push({ error: null }), (error: Error) => outcome.push({ error }));
    for (let i = 0; i < 1000 && outcome.length === 0; i++) {
      await new Promise((r) => setImmediate(r)); // not faked: lets the pending request settle
      mock.timers.tick(1000);
    }
  } finally {
    globalThis.fetch = real;
    mock.timers.reset();
  }
  assert.equal(outcome.length, 1, "getJson neither answered nor gave up");
  return { at, error: outcome[0].error };
}

test("while the API is down the waits grow from 2 to 30 seconds, and the build fails after five minutes", async () => {
  const { at, error } = await onFakeClock(() => new Response("", { status: 503 }));
  assert.deepEqual(at, [0, 2, 6, 14, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300]);
  assert.equal(at.at(-1)! * 1000, RETRY.budgetMs);
  assert.match(error!.message, /503, after 14 tries/);
});

test("a 429 that names no wait is given a minute", async () => {
  const { at, error } = await onFakeClock((n) => (n <= 2 ? new Response("", { status: 429 }) : new Response("{}")));
  assert.deepEqual(at, [0, 60, 120]);
  assert.equal(error, null);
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

/** The mock API with some answers replaced: `answer(path, n)` gives the body for the n-th request to a path, or null for the real one. */
async function withMockApi(answer: (path: string, n: number) => unknown, run: (load: (retry: typeof RETRY) => ReturnType<typeof loadLive>, asked: Map<string, number>) => Promise<void>) {
  const { server, base } = await startMockApi();
  const real = globalThis.fetch;
  const asked = new Map<string, number>();
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const path = String(url).slice(base.length);
    const n = (asked.get(path) ?? 0) + 1;
    asked.set(path, n);
    const body = answer(path, n);
    return body === null ? real(url, init) : new Response(JSON.stringify(body));
  }) as typeof fetch;
  try {
    await run((retry) => loadLive(base, retry), asked);
  } finally {
    globalThis.fetch = real;
    server.close();
  }
}
const BRIEF = { firstMs: 5, maxMs: 20, budgetMs: 100 };
const EMPTY: [string, unknown, RegExp][] = [
  ["/v1/capabilities", { capabilities: [] }, /list of tools is empty, after \d\d? tries/],
  ["/v1/solutions", { solutions: [] }, /list of bundled checks is empty, after \d\d? tries/],
  ["/x402/catalog", { capabilities: [], solutions: [] }, /x402 list of tools or of bundled checks is empty, after \d\d? tries/],
];

test("an empty tool, bundle or x402 list is waited out, and fails the build if it stays empty", async () => {
  for (const [path, body, message] of EMPTY) {
    await withMockApi((p, n) => (p === path && n <= 2 ? body : null), async (load, asked) => {
      assert.ok((await load(FAST)).capabilities.length > 10);
      assert.equal(asked.get(path), 3, path);
    });
    await withMockApi((p) => (p === path ? body : null), async (load, asked) => {
      await assert.rejects(load(BRIEF), message);
      assert.ok(asked.get(path)! > 1, path);
    });
  }
});

test("a list far from the platform facts' count is waited out, and fails the build if it stays so", async () => {
  const tool = { slug: "iban-validate", name: "x", category: "validation" };
  await withMockApi((p, n) => (p === "/v1/capabilities" && n === 1 ? { capabilities: [tool] } : null), async (load, asked) => {
    assert.ok((await load(FAST)).capabilities.length > 10);
    assert.equal(asked.get("/v1/capabilities"), 2);
  });
  await withMockApi((p) => (p === "/v1/capabilities" ? { capabilities: [tool] } : null), async (load) => {
    await assert.rejects(load(BRIEF), /lists 1 tools, but the platform facts count \d+, after \d\d? tries/);
  });
  const bundles = Array.from({ length: 20 }, (_, i) => ({ slug: `b-${i}` }));
  await withMockApi((p) => (p === "/v1/solutions" ? { solutions: bundles } : null), async (load) => {
    await assert.rejects(load(BRIEF), /lists 20 bundled checks, but the platform facts count 1, after \d\d? tries/);
  });
});

test("facts that are behind the lists are read again instead of failing the build, and empty facts are waited out", async () => {
  const { facts } = await (async () => { const { server, base } = await startMockApi(); try { return await loadLive(base); } finally { server.close(); } })();
  const old = { ...facts, capability_counts: { ...facts.capability_counts, active_visible: 500 } };
  await withMockApi((p, n) => (p === "/v1/platform/facts" && n === 1 ? old : null), async (load, asked) => {
    assert.equal((await load(FAST)).facts.capability_counts.active_visible, facts.capability_counts.active_visible);
    assert.equal(asked.get("/v1/capabilities"), 1);
  });
  await withMockApi((p) => (p === "/v1/platform/facts" ? { ...facts, solution_count_active: 0 } : null), async (load) => {
    await assert.rejects(load(BRIEF), /count no tools or no bundled checks/);
  });
});

test("counts may differ by 5%, and by 5 on a short list", () => {
  assert.ok(countsAgree(288, 288) && countsAgree(273, 288) && countsAgree(303, 288) && countsAgree(89, 94));
  assert.ok(!countsAgree(272, 288) && !countsAgree(304, 288) && !countsAgree(88, 94) && !countsAgree(1, 288));
});

test("limitations are read in batches of 100, and one by one from an API without the batch routes", async () => {
  const read = async (batch: boolean) => {
    const { server, base, requests } = await startMockApi({ batch });
    try {
      const d = await loadLive(base);
      return { d, asked: requests.filter((p) => p.startsWith("/v1/public/ops/limitations/")) };
    } finally {
      server.close();
    }
  };
  const now = await read(true);
  assert.deepEqual(now.asked, ["/v1/public/ops/limitations/batch", "/v1/public/ops/limitations/batch/solutions"]);
  const before = await read(false);
  assert.equal(before.asked.length, 2 + before.d.capabilities.length + before.d.solutions.length);
  assert.deepEqual(before.d.limitations, now.d.limitations);
  assert.deepEqual(before.d.solutionLimitations, now.d.solutionLimitations);

  const { facts, capabilities } = now.d;
  const many = Array.from({ length: 205 }, (_, i) => ({ ...capabilities[0], slug: `tool-${i}` }));
  const counted = { ...facts, capability_counts: { ...facts.capability_counts, active_visible: many.length } };
  await withMockApi((p) => (p === "/v1/platform/facts" ? counted : p === "/v1/capabilities" ? { capabilities: many } : null), async (load, asked) => {
    assert.equal((await load(FAST)).limitations.size, 205);
    const sizes = [...asked.keys()].filter((p) => p.startsWith("/v1/public/ops/limitations/batch?")).map((p) => p.split(",").length);
    assert.deepEqual(sizes, [100, 100, 5]);
  });
});

test("a tool or bundle missing from the batch answer fails the build, naming it", async () => {
  const cases: [string, unknown, RegExp][] = [
    ["/v1/public/ops/limitations/batch?", { capabilities: [] }, /limitations\/batch\?.*the answer leaves out .*uk-company-data/],
    ["/v1/public/ops/limitations/batch/solutions?", { solutions: [] }, /the answer leaves out fixture-company-check/],
    // An entry without its list is no better than no entry.
    ["/v1/public/ops/limitations/batch/solutions?", { solutions: [{ solution_slug: "fixture-company-check" }] }, /leaves out fixture-company-check/],
  ];
  for (const [path, body, message] of cases) {
    await withMockApi((p) => (p.startsWith(path) ? body : null), async (load, asked) => {
      await assert.rejects(load(BRIEF), message);
      assert.ok(![...asked.keys()].some((p) => /limitations\/(capabilities|solutions)\//.test(p)), "fell back to single reads");
    });
  }
});
