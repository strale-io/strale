import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COUNTRY_TO_CAPABILITY } from "./website-to-company.js";
import { getDeactivatedCapabilities } from "./auto-register.js";

// AU used to route to australian-company-data, deactivated on 2026-04-29, so
// every Australian domain silently fell through to WHOIS-only.
describe("website-to-company routing table", () => {
  it("never routes to a deactivated capability", () => {
    const dead = getDeactivatedCapabilities();
    // Lithuania is off only while its register blocks our host (see the
    // reason in auto-register.ts) and is expected back; the route simply finds
    // no executor meanwhile. Anything else on this list must be removed from
    // the table, as Australia was.
    const expectedBack = new Set(["lithuanian-company-data"]);
    const bad = Object.entries(COUNTRY_TO_CAPABILITY)
      .filter(([, v]) => dead.has(v.slug) && !expectedBack.has(v.slug))
      .map(([cc, v]) => `${cc} -> ${v.slug}`);
    expect(bad).toEqual([]);
  });
  it("routes only to capabilities that exist", () => {
    const manifests = new URL("../../../../manifests/", import.meta.url);
    const missing = Object.entries(COUNTRY_TO_CAPABILITY).filter(([, v]) => !existsSync(new URL(`${v.slug}.yaml`, manifests))).map(([cc, v]) => `${cc} -> ${v.slug}`);
    expect(missing).toEqual([]);
  });
  it("does not route Australia to a name search it cannot do", () => {
    expect(COUNTRY_TO_CAPABILITY.AU).toBeUndefined();
  });
});
