import { afterEach, expect, it, vi } from "vitest";
import { brregProvider } from "./lib/vat-providers/brreg.js";
import { getExecutor } from "./index.js";
import "./vat-validate.js";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("an older answer served because the source failed says why without naming a setting or a host", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const validate = vi.spyOn(brregProvider, "validate").mockResolvedValueOnce({ valid: true, company_name: "Example AS" } as never);
  const run = () => getExecutor("vat-validate")!({ vat_number: "NO923609016MVA" });
  await run();
  vi.setSystemTime(Date.now() + 48 * 60 * 60 * 1000);
  for (const [raw, shown] of [
    ["HMRC_CLIENT_ID is required.", "This source isn't available right now."],
    ["VIES returned HTTP 503", "VIES returned HTTP 503"],
    ["getaddrinfo ENOTFOUND internal.example", "Service temporarily unreachable"],
  ]) {
    validate.mockRejectedValueOnce(new Error(raw));
    expect((await run()).output).toMatchObject({ company_name: "Example AS", stale: true, stale_reason: shown });
  }
});
