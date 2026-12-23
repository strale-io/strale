/**
 * What a caller is quoted for pep-check on both rails, read from a database
 * with the real schema before and after startup block 0193: the wallet quote
 * (POST /v1/do with dry_run) and the x402 challenge (POST /x402/v2/pep-check).
 * x402 has no price of its own; this pins that it follows the same column.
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
import { runMigration0193_repricePepCheck } from "../startup-migrations/blocks/0193-reprice-pep-check.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", () => ({ getDb: () => state.db }));

process.env.EUR_USD_RATE = "1.08";
process.env.X402_NETWORK = "base-sepolia";
process.env.X402_WALLET_ADDRESS = "0x2222222222222222222222222222222222222222";
process.env.DILISENSE_API_KEY = "test-key-never-sent";

const { doRoute } = await import("./do.js");
const { x402GatewayV2, __resetX402CacheForTests } = await import("./x402-gateway-v2.js");

const KEY = "sk_live_" + "ab".repeat(32);
const app = new Hono().route("/v1", doRoute).route("/x402", x402GatewayV2);
const manifest = yaml.load(
  readFileSync(resolve(import.meta.dirname, "../../../../manifests/pep-check.yaml"), "utf8"),
) as { price_cents: number; input_schema: unknown };

let pg: PGlite;

beforeEach(async () => {
  pg = await realSchemaDb();
  const db = drizzle(pg, { schema });
  // postgres-js hands back the rows themselves; PGlite wraps them.
  const execute = db.execute.bind(db);
  state.db = Object.assign(db, { execute: async (q: never) => ((await execute(q)) as { rows: unknown[] }).rows });
  await pg.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                               is_active, visible, x402_enabled, marketplace_eligible, lifecycle_state)
     VALUES ('pep-check', 'PEP Check', 'd', 'compliance', $1, '{}', 5, true, true, true, true, 'active')`,
    [JSON.stringify(manifest.input_schema)],
  );
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO users (email, api_key_hash, key_prefix) VALUES ('buyer@example.com', $1, $2) RETURNING id`,
    [hashApiKey(KEY), getKeyPrefix(KEY)],
  );
  await pg.query(`INSERT INTO wallets (user_id, balance_cents) VALUES ($1, 19)`, [rows[0].id]);
}, 60_000);

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const walletQuote = async (maxPriceCents: number) => {
  const res = await post(
    "/v1/do",
    { capability_slug: "pep-check", inputs: { name: "Example Person" }, max_price_cents: maxPriceCents, dry_run: true },
    { authorization: `Bearer ${KEY}` },
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

const x402Amount = async () => {
  __resetX402CacheForTests();
  const res = await post("/x402/v2/pep-check", { name: "Example Person" });
  expect(res.status).toBe(402);
  const body = (await res.json()) as { accepts: Array<{ amount: string }> };
  return body.accepts[0].amount;
};

const applyBlock = () => runMigration0193_repricePepCheck(recordingExecutor(pg).tx);

describe("pep-check quoted price", { timeout: 60_000 }, () => {
  it("wallet: 5 cents before the block, 20 after, and a 19-cent wallet no longer covers it", async () => {
    expect((await walletQuote(100)).body).toMatchObject({ price_cents: 5, wallet_sufficient: true });
    await applyBlock();
    expect(manifest.price_cents).toBe(20);
    expect((await walletQuote(100)).body).toMatchObject({
      would_execute: "pep-check",
      price_cents: manifest.price_cents,
      wallet_sufficient: false,
    });
  });

  it("wallet: a max_price_cents below 20 is refused after the block, 20 is accepted", async () => {
    expect((await walletQuote(10)).status).toBe(200);
    await applyBlock();
    const refused = await walletQuote(19);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.body.price_cents).toBeUndefined();
    expect((await walletQuote(20)).body).toMatchObject({ price_cents: 20 });
  });

  it("x402: the challenge asks 0.054 USDC before the block and 0.216 after, at 1.08 USD per EUR", async () => {
    expect(await x402Amount()).toBe("54000");
    await applyBlock();
    expect(await x402Amount()).toBe("216000");
  });
});
