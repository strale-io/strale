import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal, refusalDetails } from "../lib/capability-refusal.js";
import "./shipping-cost-estimate.js";

async function services(service?: unknown): Promise<string[]> {
  const result = await getExecutor("shipping-cost-estimate")!({ origin_country: "SE", destination_country: "DE", weight_kg: 2, service });
  return [...new Set((result.output.estimates as { service: string }[]).map((e) => e.service))];
}

describe("shipping-cost-estimate", () => {
  it.each(["teleport", "overnight", 5])("refuses the unknown service %s as a mistake in the call", async (service) => {
    const error = await services(service).catch((e: unknown) => e);
    expect(isCapabilityRefusal(error)).toBe(true);
    expect((error as Error).message).toBe("'service' must be economy, standard or express.");
    expect(refusalDetails(error)).toMatchObject({ retryable: false, field: "service" });
  });

  it("answers a known service in any case, and all three without one", async () => {
    expect(await services(" Express ")).toEqual(["express"]);
    for (const none of [undefined, null, ""]) expect(await services(none)).toEqual(["economy", "standard", "express"]);
  });
});
