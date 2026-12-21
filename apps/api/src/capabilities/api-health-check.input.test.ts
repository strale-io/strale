/** api-health-check: SSRF refusal and a bad timeout are input errors, never a billed is_healthy:false (audit 2026-12-21). */
import { describe, expect, it } from "vitest";
import { getDirectExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import "./api-health-check.js";

const run = (i: Record<string, unknown>) => getDirectExecutor("api-health-check")!(i);

describe("api-health-check inputs", () => {
  it("throws, rather than returning is_healthy:false, for a private address", async () => {
    await expect(run({ url: "http://169.254.169.254/latest/meta-data" })).rejects.toThrow();
  });

  it.each([-1, 0, 5, 31000, Number.NaN, "abc"])("rejects timeout %s up front as an input refusal", async (timeout) => {
    const err = await run({ url: "https://example.com", timeout }).then(() => null, (e: unknown) => e);
    expect(isCapabilityRefusal(err)).toBe(true);
  });
});
