import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { DELISTED_SOLUTIONS, SOLUTIONS } from "../db/solution-catalogue.js";
import { PROVIDERS, getActiveProviders, getRetiredProviders } from "./dependency-manifest.js";
import { PROHIBITED_UPSTREAM_HOSTS, VENDOR_TERMS_RECORDS } from "./vendor-terms.js";
import type { AppEnv } from "../types.js";

/**
 * Petter approved on 2026-12-23 ("Pause the three crypto-data tools? - yes,
 * see if we can find replacements") pausing the three tools that read
 * DefiLlama, whose terms do not cover our paid use (DEC-20261023-A).
 *
 * This holds the paused state: nothing sells the data and no live path calls
 * the source. PAUSED is the list to shorten when a tool is relisted on another
 * source. Block 0189's own test is startup-migration-0189.test.ts.
 */
const PAUSED: readonly string[] = ["protocol-tvl-lookup", "protocol-fees-lookup", "stablecoin-flow-check"];
const HOSTS = ["api.llama.fi", "stablecoins.llama.fi", "bridges.llama.fi"];
const repoRoot = resolve(import.meta.dirname, "../../../..");
const manifest = (slug: string) => readFileSync(resolve(repoRoot, `manifests/${slug}.yaml`), "utf8");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the three crypto-data tools are paused (Petter, 2026-12-23)", () => {
  it.each(PAUSED)("%s is in DEACTIVATED with the approval and the rule, so auto-register skips it", (slug) => {
    const reason = getDeactivatedCapabilities().get(slug);
    expect(reason, `${slug} must be in DEACTIVATED`).toBeDefined();
    expect(reason).toContain("Petter, 2026-12-23");
    expect(reason).toContain("DEC-20261023-A");
    expect(reason).toContain("Block 0189");
    expect(reason).toMatch(/Relist only/);
  });

  it.each(PAUSED)("%s's manifest says it is unavailable", (slug) => {
    expect(manifest(slug)).toMatch(/^description: "Currently unavailable\. /m);
  });

  it("the source's API hosts are prohibited upstreams with a terms record", () => {
    for (const host of HOSTS) {
      expect(PROHIBITED_UPSTREAM_HOSTS.has(host), host).toBe(true);
      const record = VENDOR_TERMS_RECORDS.find((r) => r.hosts.includes(host));
      expect(record?.resale).toBe("prohibited");
      expect(record?.terms_url).toBe("https://defillama.com/terms");
      expect(record?.decision_ref).toContain("2026-12-23");
    }
  });
});

describe("no bundle sells a paused tool", () => {
  it("web3-protocol-health, which rests on all three, is the only bundle using them and is off sale", () => {
    const using = SOLUTIONS.filter((s) => s.steps.some((st) => PAUSED.includes(st.capabilitySlug)));
    expect(using.map((s) => s.slug)).toEqual(["web3-protocol-health"]);
    expect(DELISTED_SOLUTIONS["web3-protocol-health"]).toContain("block 0189");
  });

  it("no bundle suggests a paused tool as a next step", () => {
    expect(SOLUTIONS.filter((s) => s.extendsWith.some((e) => PAUSED.includes(e))).map((s) => s.slug)).toEqual([]);
  });

  it("web3-pre-trade no longer takes a protocol or claims a protocol check, and costs no more than its steps", () => {
    const s = SOLUTIONS.find((x) => x.slug === "web3-pre-trade")!;
    expect(s.steps.map((st) => st.capabilitySlug)).toEqual([
      "crypto-price", "token-security-check", "wallet-risk-score", "fear-greed-index", "gas-price-check",
    ]);
    expect(s.steps.map((st) => st.stepOrder)).toEqual([1, 2, 3, 4, 5]);
    expect(Object.keys((s.inputSchema as { properties: object }).properties)).toEqual(["token_id", "contract_address", "chain_id"]);
    expect(Object.keys(s.exampleInput!)).not.toContain("protocol");
    expect(`${s.name} ${s.marketingName} ${s.description} ${s.agentDescription}`).not.toMatch(/protocol|defi trade/i);
    const sum = s.steps
      .map((st) => Number(manifest(st.capabilitySlug).match(/^price_cents: (\d+)/m)![1]))
      .reduce((a, b) => a + b, 0);
    expect(s.componentSumCents).toBe(sum);
    expect(s.priceCents).toBeLessThanOrEqual(sum);
  });
});

describe("no live path calls the source", () => {
  it("its provider entry stays on record but is not probed", () => {
    expect(PROVIDERS.some((p) => p.name === "defillama")).toBe(true);
    expect(getActiveProviders().map((p) => p.name)).not.toContain("defillama");
    // Held, not retired: the paused executors still name the host, which the
    // invariant checker reports as an unfinished migration for a retired one.
    expect(getRetiredProviders().map((p) => p.name)).not.toContain("defillama");
  });

  it.each([
    ["protocol-risk", "protocol", "aave-v3"],
    ["cross-protocol-exposure", "protocol", "aave-v3"],
    ["bridge-legitimacy", "bridge", "stargate"],
  ] as const)("the web3-assurance check %s refuses without a request", async (name, targetType, target) => {
    const { getEvaluator } = await import("../web3-assurance/evaluators/index.js");
    await import("../web3-assurance/index.js");
    const spy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network call"));
    const result = await getEvaluator(name)!.run({ target, targetType, chain: "ethereum", mode: "outbound" });
    expect(spy).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    expect(result.evidence).toBeNull();
    expect(result.error).toMatch(/terms do not cover this use/);
  });

  it("GET /v1/web3-assurance/trust-index answers 503 and calls nothing, also with ?force=true", async () => {
    const { trustIndexRoute } = await import("../web3-assurance/trust-index.js");
    const spy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network call"));
    const app = new Hono<AppEnv>().route("/v1/web3-assurance/trust-index", trustIndexRoute);
    for (const query of ["", "?force=true"]) {
      const res = await app.request(`/v1/web3-assurance/trust-index${query}`);
      expect(res.status).toBe(503);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error_code).toBe("capability_unavailable");
      expect(String(body.message)).toMatch(/temporarily unavailable/);
      expect(body).not.toHaveProperty("entries");
    }
    expect(spy).not.toHaveBeenCalled();
  }, 20_000);
});
