/**
 * What a caller is quoted for the nine tools of startup block 0216, read from a
 * database with the real schema before and after the block: the wallet quote
 * (POST /v1/do with dry_run) and the x402 challenge (POST /x402/v2/<slug>).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import yaml from "js-yaml";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../db/schema.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { REPRICES_0216, runMigration0216_repriceNineTools } from "../startup-migrations/blocks/0216-reprice-nine-tools.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", () => ({ getDb: () => state.db }));

process.env.EUR_USD_RATE = "1.08";
process.env.X402_NETWORK = "base-sepolia";
process.env.X402_WALLET_ADDRESS = "0x2222222222222222222222222222222222222222";

// The quote refuses a tool whose key is missing; no supplier is called here.
for (const name of ["NTA_HOUJIN_APP_ID", "SERPER_API_KEY", "ANTHROPIC_API_KEY", "BROWSERLESS_URL", "BROWSERLESS_API_KEY"]) process.env[name] ??= "test-key-never-sent";

const { doRoute } = await import("./do.js");
const { x402GatewayV2, __resetX402CacheForTests } = await import("./x402-gateway-v2.js");

const KEY = "sk_live_" + "ab".repeat(32);
const app = new Hono().route("/v1", doRoute).route("/x402", x402GatewayV2);
const manifest = (slug: string) =>
  yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`), "utf8")) as {
    input_schema: unknown;
    test_fixtures?: { known_answer?: { input?: Record<string, unknown> }; health_check_input?: Record<string, unknown> };
  };
const inputFor = (slug: string) => {
  const f = manifest(slug).test_fixtures;
  return f?.known_answer?.input ?? f?.health_check_input ?? {};
};

let pg: PGlite;

beforeEach(async () => {
  pg = await realSchemaDb();
  const db = drizzle(pg, { schema });
  // postgres-js hands back the rows themselves; PGlite wraps them.
  const execute = db.execute.bind(db);
  state.db = Object.assign(db, { execute: async (q: never) => ((await execute(q)) as { rows: unknown[] }).rows });
  for (const { slug, from } of REPRICES_0216) {
    await pg.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                                 is_active, visible, x402_enabled, marketplace_eligible, lifecycle_state)
       VALUES ($1, $1, 'd', 'data-extraction', $2, '{}', $3, true, true, true, true, 'active')`,
      [slug, JSON.stringify(manifest(slug).input_schema), from],
    );
  }
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO users (email, api_key_hash, key_prefix) VALUES ('buyer@example.com', $1, $2) RETURNING id`,
    [hashApiKey(KEY), getKeyPrefix(KEY)],
  );
  await pg.query(`INSERT INTO wallets (user_id, balance_cents) VALUES ($1, 200)`, [rows[0].id]);
}, 60_000);

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const walletQuote = async (slug: string, maxPriceCents: number) => {
  const res = await post(
    "/v1/do",
    { capability_slug: slug, inputs: inputFor(slug), max_price_cents: maxPriceCents, dry_run: true },
    { authorization: `Bearer ${KEY}` },
  );
  return { status: res.status, price: ((await res.json()) as { price_cents?: number }).price_cents };
};

const x402Usdc = async (slug: string) => {
  __resetX402CacheForTests();
  const res = await post(`/x402/v2/${slug}`, inputFor(slug));
  expect(res.status, slug).toBe(402);
  const body = (await res.json()) as { accepts: Array<{ amount: string }> };
  return Number(body.accepts[0].amount) / 1e6;
};

describe("the nine repriced tools", { timeout: 60_000 }, () => {
  it.each([...REPRICES_0216])("$slug: $from cents before the block and $to after it, from a wallet and over x402", async ({ slug, from, to }) => {
    expect((await walletQuote(slug, 100)).price).toBe(from);
    expect(await x402Usdc(slug)).toBeCloseTo((from / 100) * 1.08, 6);
    await runMigration0216_repriceNineTools(recordingExecutor(pg).tx);
    // A caller whose own ceiling is the new price is served; one cent less is refused.
    expect((await walletQuote(slug, to)).price).toBe(to);
    expect((await walletQuote(slug, to - 1)).status).toBeGreaterThanOrEqual(400);
    expect(await x402Usdc(slug)).toBeCloseTo((to / 100) * 1.08, 6);
  });
});
