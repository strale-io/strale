import { readdirSync, readFileSync } from "node:fs";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { readRunBody } from "./request-body.js";

const read = (body: unknown, batch = false) => readRunBody(JSON.stringify(body), { batch });
const refused = (name: string, batch = false) => {
  const answer = read({ [name]: 5 }, batch);
  return "refusal" in answer ? answer.refusal.message : null;
};

describe("readRunBody", () => {
  it.each([
    "maxPriceCents", "max_price", "max_price_eur", "max_price_usd", "max_price_dollars", "max_price_per_call", "max_price_per_call_cents", "max_price_cents_per_call",
    "max_budget_cents", "max_budget", "budget_cents", "budget_limit", "max_cents", "max_charge_cents", "max_cost_cents", "max_spend_cents", "price_limit",
  ])("%s is read as a misspelt price limit, and named for the route", (name) => {
    expect(refused(name)).toContain("Use 'max_price_cents'.");
    expect(refused(name, true)).toContain("Use 'max_total_price_cents'.");
  });

  it("no input of a tool, and no documented field, is taken for one", () => {
    const folder = new URL("../../../../../manifests/", import.meta.url);
    const inputs = readdirSync(folder).filter((f) => f.endsWith(".yaml")).flatMap((f) =>
      Object.keys((yaml.load(readFileSync(new URL(f, folder), "utf8")) as { input_schema?: { properties?: object } }).input_schema?.properties ?? {}));
    expect(inputs.length).toBeGreaterThan(300);
    const documented = ["category", "require_fresh", "max_latency_ms", "timeout_seconds", "callback_url", "min_sqs"];
    expect([...new Set([...inputs, ...documented])].filter((name) => /is not a field here/.test(refused(name) ?? ""))).toEqual([]);
  });

  it("an empty list of inputs is an object without fields, as PHP sends it; in a batch it stays a list", () => {
    expect(read({ task: "x", inputs: [] })).toEqual({ body: { task: "x", inputs: {} } });
    expect(read({ inputs: [] }, true)).toEqual({ body: { inputs: [] } });
    expect(read({ inputs: [1] })).toHaveProperty("refusal");
  });
});
