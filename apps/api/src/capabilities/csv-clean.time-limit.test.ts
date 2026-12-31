/** csv-clean runs under the same time limit as csv-to-json. */
import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/time-limit.js", () => ({
  withinOneCall: (_work: () => unknown, onLimit: () => Error) => { throw onLimit(); },
}));

import "./csv-clean.js";
import { getDirectExecutor } from "./index.js";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";

describe("csv-clean", () => {
  it("refuses, unbilled, what cannot be cleaned in one call", async () => {
    await expect(getDirectExecutor("csv-clean")!({ csv: "a,b\n1,2" })).rejects.toThrow(CapabilityRefusalError);
  });
});
