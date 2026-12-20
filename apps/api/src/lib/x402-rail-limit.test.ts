/**
 * The x402 rail limiter: 60/min per IP, or 300/min for an IP with a payment
 * settled in the last 15 minutes, in the rail's own per-IP bucket.
 *
 * Why: every x402 call is two requests (the unpaid 402 challenge, then the
 * paid retry), and the flat 60/min turned away our largest paying agent
 * 1,838 times in the week to 2026-12-20. The limiter exists to bound
 * facilitator verifications forced by junk payment headers (WP0 §3, CR-12),
 * so a caller only reaches the higher ceiling after a payment settles: a
 * verified-but-unsettled authorization can be replayed and verify again,
 * a settled one has burnt its nonce.
 */
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { markVerifiedX402Payer, rateLimitByIp, rateLimitX402Rail, X402_VERIFIED_PAYER_TTL_MS } from "./rate-limit.js";

// The rail limiter in front of a stand-in for the gateway: a request whose
// payment header is "good" settles (and marks the caller, as the real gateway
// does after settlement succeeds); anything else does not.
function makeApp() {
  const app = new Hono();
  app.use("/x402/*", rateLimitX402Rail(60, 300, 60_000));
  app.all("/x402/:slug", (c) => {
    const payment = c.req.header("x-payment");
    if (!payment) return c.json({ accepts: [] }, 402);
    if (payment !== "good") return c.json({ error: "Payment verification failed" }, 402);
    markVerifiedX402Payer(c);
    return c.json({ ok: true }, 200);
  });
  return app;
}

let ipCounter = 0;
function freshIp() { ipCounter++; return `203.0.113.${ipCounter % 250}`; }

async function call(app: Hono, ip: string, payment?: string) {
  const headers: Record<string, string> = { "x-forwarded-for": ip };
  if (payment !== undefined) headers["x-payment"] = payment;
  return app.request("/x402/dns-lookup", { method: "POST", headers });
}

async function statuses(app: Hono, ip: string, n: number, payment?: string) {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((await call(app, ip, payment)).status);
  return out;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-20T18:00:00Z"));
});

describe("x402 rail limiter", () => {
  it("keeps 60/min for a caller that has not paid", async () => {
    const app = makeApp();
    const ip = freshIp();
    const s = await statuses(app, ip, 61);
    expect(s.slice(0, 60).every((x) => x === 402)).toBe(true);
    const limited = await call(app, ip);
    expect(s[60]).toBe(429);
    expect(limited.headers.get("X-RateLimit-Limit")).toBe("60");
  });

  it("keeps 60/min for junk or never-settled payment headers", async () => {
    const app = makeApp();
    const ip = freshIp();
    const s = await statuses(app, ip, 61, "junk");
    expect(s.filter((x) => x === 429)).toEqual([429]);
    expect(s[60]).toBe(429);
  });

  it("lets a verified payer make challenge-plus-payment pairs past 60/min, up to 300", async () => {
    const app = makeApp();
    const ip = freshIp();
    // 150 paid calls in one minute: 300 requests, each pair a challenge then a payment.
    const out: number[] = [];
    for (let i = 0; i < 150; i++) {
      out.push((await call(app, ip)).status);
      out.push((await call(app, ip, "good")).status);
    }
    expect(out.filter((x) => x === 429)).toEqual([]);
    expect(out.filter((x) => x === 200)).toHaveLength(150);
    const over = await call(app, ip, "good");
    expect(over.status).toBe(429);
    expect(over.headers.get("X-RateLimit-Limit")).toBe("300");
  });

  it("does not lift another IP", async () => {
    const app = makeApp();
    const payer = freshIp();
    const other = freshIp();
    await call(app, payer, "good");
    const s = await statuses(app, other, 61);
    expect(s[60]).toBe(429);
  });

  it("drops back to 60/min once the mark is 15 minutes old", async () => {
    const app = makeApp();
    const ip = freshIp();
    await call(app, ip, "good");
    vi.advanceTimersByTime(X402_VERIFIED_PAYER_TTL_MS + 1);
    const s = await statuses(app, ip, 61);
    expect(s[60]).toBe(429);
  });

  it("never lifts the shared bucket for callers with no usable IP", async () => {
    const app = new Hono();
    app.use("/x402/*", rateLimitX402Rail(60, 300, 60_000));
    app.all("/x402/:slug", (c) => { markVerifiedX402Payer(c); return c.json({ ok: true }); });
    // A private address is not a usable client IP, so these share "unknown".
    const out: number[] = [];
    for (let i = 0; i < 61; i++) {
      out.push((await app.request("/x402/x", { method: "POST", headers: { "x-forwarded-for": "10.0.0.1" } })).status);
    }
    expect(out[60]).toBe(429);
  });
});

describe("own bucket", () => {
  it("a payer busy on the rail keeps its allowance on the shared IP limiters", async () => {
    const app = makeApp();
    app.use("/mcp", rateLimitByIp(60, 60_000));
    app.post("/mcp", (c) => c.json({ ok: true }));
    const ip = freshIp();
    for (let i = 0; i < 100; i++) {
      await call(app, ip);
      await call(app, ip, "good");
    }
    const mcp = await app.request("/mcp", { method: "POST", headers: { "x-forwarded-for": ip } });
    expect(mcp.status).toBe(200);
    expect(mcp.headers.get("X-RateLimit-Remaining")).toBe("59");
  });
});

describe("wiring", () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

  it("app.ts puts the payer-aware limiter on the x402 rail", () => {
    expect(src("../app.ts")).toMatch(/const x402RailLimiter = rateLimitX402Rail\(60, 300, 60_000\);/);
  });

  it("every x402 settlement site marks the caller, and verification sites do not", () => {
    const gateway = src("../routes/x402-gateway-v2.ts");
    expect(gateway.match(/settlementId = settled\.settlementId;\n(?:\s*\/\/.*\n)*\s*markVerifiedX402Payer\(c\);/g)).toHaveLength(2);
    expect(gateway.match(/markVerifiedX402Payer\(c\)/g)).toHaveLength(2);
    expect(src("../routes/do.ts")).not.toMatch(/markVerifiedX402Payer/);
  });
});
