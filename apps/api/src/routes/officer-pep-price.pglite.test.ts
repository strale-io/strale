/**
 * What a caller is quoted for officer-pep-screen, read from a database with the
 * real schema before and after startup blocks 0194 and 0207: the wallet quote (POST /v1/do
 * with dry_run) and the x402 challenge (POST /x402/v2/officer-pep-screen). The
 * tool is not on sale over x402 today; this pins that the challenge would follow
 * the same column once it is.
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
import { runMigration0194_repriceOfficerPepScreen } from "../startup-migrations/blocks/0194-reprice-officer-pep-screen.js";
import { runMigration0207_officerPepScreenPriceBack } from "../startup-migrations/blocks/0207-officer-pep-screen-price-back.js";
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
  readFileSync(resolve(import.meta.dirname, "../../../../manifests/officer-pep-screen.yaml"), "utf8"),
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
     VALUES ('officer-pep-screen', 'Officer PEP Screen', 'd', 'compliance', $1, '{}', 25, true, true, true, true, 'active')`,
    [JSON.stringify(manifest.input_schema)],
  );
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO users (email, api_key_hash, key_prefix) VALUES ('buyer@example.com', $1, $2) RETURNING id`,
    [hashApiKey(KEY), getKeyPrefix(KEY)],
  );
  await pg.query(`INSERT INTO wallets (user_id, balance_cents) VALUES ($1, 59)`, [rows[0].id]);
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
    { capability_slug: "officer-pep-screen", inputs: { officers: ["Example Person"] }, max_price_cents: maxPriceCents, dry_run: true },
    { authorization: `Bearer ${KEY}` },
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

const x402Amount = async () => {
  __resetX402CacheForTests();
  const res = await post("/x402/v2/officer-pep-screen", { officers: ["Example Person"] });
  expect(res.status).toBe(402);
  const body = (await res.json()) as { accepts: Array<{ amount: string }> };
  return body.accepts[0].amount;
};

const applyBlock = () => runMigration0194_repriceOfficerPepScreen(recordingExecutor(pg).tx);
const applyWayBack = () => runMigration0207_officerPepScreenPriceBack(recordingExecutor(pg).tx);

describe("officer-pep-screen quoted price", { timeout: 60_000 }, () => {
  it("wallet: 25 cents before the block, 60 after, and a 59-cent wallet no longer covers it", async () => {
    expect((await walletQuote(100)).body).toMatchObject({ price_cents: 25, wallet_sufficient: true });
    await applyBlock();
    expect((await walletQuote(100)).body).toMatchObject({
      would_execute: "officer-pep-screen",
      price_cents: 60,
      wallet_sufficient: false,
    });
  });

  it("wallet: a max_price_cents below 60 is refused after the block, 60 is accepted", async () => {
    expect((await walletQuote(30)).status).toBe(200);
    await applyBlock();
    const refused = await walletQuote(59);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.body.price_cents).toBeUndefined();
    expect((await walletQuote(60)).body).toMatchObject({ price_cents: 60 });
  });

  it("x402: the challenge asks 0.27 USDC before the block and 0.648 after, at 1.08 USD per EUR", async () => {
    expect(await x402Amount()).toBe("270000");
    await applyBlock();
    expect(await x402Amount()).toBe("648000");
  });

  it("the way back: 25 cents again in the wallet quote and the x402 challenge, and a 30-cent cap is accepted", async () => {
    await applyBlock();
    await applyWayBack();
    expect(manifest.price_cents).toBe(25);
    expect((await walletQuote(30)).body).toMatchObject({ price_cents: manifest.price_cents, wallet_sufficient: true });
    expect(await x402Amount()).toBe("270000");
  });
});
