import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  STRALE_REGISTRY_USER_AGENT,
  STRALE_SITE_URL,
  STRALE_USER_AGENT,
  straleCapabilityUserAgent,
} from "./user-agent.js";
import { STRALE_USER_AGENT as FROM_SITE_ACCESS } from "./site-access.js";

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "__fixtures__" && name !== "node_modules") sourceFiles(p, out);
    } else if (p.endsWith(".ts") && !p.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

// Three executors still carry a silent catch recorded in the upstream-catch
// baseline (scripts/upstream-catch-baseline.json), and the guard fingerprints
// the whole handler, so touching their User-Agent line would trip it. They are
// moved to strale.io together with the catch fix; this list may only shrink.
const PENDING_WITH_BASELINED_CATCH = [
  "capabilities/cz-company-data.ts",
  "capabilities/eurostat-data.ts",
  "capabilities/linkedin-url-validate.ts",
];

describe("outbound user agents (DEC-20261105-A)", () => {
  it("name strale.io, and one constant serves site-access too", () => {
    expect(STRALE_SITE_URL).toBe("https://strale.io");
    expect(STRALE_USER_AGENT).toContain("+https://strale.io");
    expect(STRALE_REGISTRY_USER_AGENT).toBe("Strale/1.0 (+https://strale.io)");
    expect(straleCapabilityUserAgent("email-finder", "why")).toBe(
      "StraleBot/1.0 (+https://strale.io/capabilities/email-finder; why)",
    );
    expect(FROM_SITE_ACCESS).toBe(STRALE_USER_AGENT);
  });

  it("no executor or library file writes strale.dev into a User-Agent", () => {
    const offenders: string[] = [];
    for (const f of sourceFiles(join(__dirname, ".."))) {
      if (PENDING_WITH_BASELINED_CATCH.some((p) => f.endsWith(p))) continue;
      const lines = readFileSync(f, "utf8").split("\n");
      lines.forEach((l, i) => {
        if (/strale\.dev/.test(l) && /(user-agent|user_agent|StraleBot|Strale\/1\.0)/i.test(l)) offenders.push(`${f}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
