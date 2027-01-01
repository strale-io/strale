import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { DELISTED_SOLUTIONS, PRICE_BAND_MAX_CENTS, PRICE_BAND_MIN_CENTS, SOLUTIONS } from "./solution-catalogue.js";
import { buildAllKybSolutions, COUNTRIES } from "./kyb-solution-builders.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";

/**
 * Static guard over every sellable bundle: the hand-written ones in
 * solution-catalogue.ts and the 60 generated KYB / invoice ones in
 * kyb-solution-builders.ts, read against the capability manifests and the
 * DEACTIVATED list. It exists because three separate defects of this class
 * reached the live catalogue (Google round-2 audit, 2026-12-21) and none was
 * visible to any test: a bundle sold below the cost of its own steps, a bundle
 * that calls a switched-off tool, and a step input map naming a key the step's
 * capability does not accept, so step 1 failed on every call.
 *
 * Pure: reads manifests/*.yaml and the two definition modules. No database,
 * no network.
 */

type Step = { capabilitySlug: string; stepOrder: number; inputMap: Record<string, string> };
type Def = {
  slug: string;
  priceCents: number;
  componentSumCents: number;
  inputSchema: Record<string, unknown>;
  steps: Step[];
};

const MANIFEST_DIR = resolve(import.meta.dirname, "../../../../manifests");
const manifests = new Map<string, Record<string, any>>();
for (const f of readdirSync(MANIFEST_DIR)) {
  if (!f.endsWith(".yaml")) continue;
  const m = yaml.load(readFileSync(resolve(MANIFEST_DIR, f), "utf8")) as Record<string, any>;
  manifests.set(m.slug, m);
}

/**
 * Manifest `required` entries the executor does not enforce. Each is proved
 * against the executor's own source by the test below, so an entry cannot go
 * stale or hide a real gap.
 */
const REQUIRED_NOT_ENFORCED: Record<string, { key: string; executorPattern: RegExp; why: string }[]> = {
  "adverse-media-check": [
    { key: "name", executorPattern: /input\.entity_name/, why: "the executor reads entity_name as the alias the manifest documents" },
  ],
  "insolvency-check": [
    { key: "company_name", executorPattern: /!companyName && !companyNumber/, why: "the executor accepts company_number alone" },
  ],
};

const dead = getDeactivatedCapabilities();
const all: Def[] = [...SOLUTIONS, ...buildAllKybSolutions()] as Def[];
const delisted = (slug: string) => slug in DELISTED_SOLUTIONS;
const live = all.filter((s) => !delisted(s.slug));

/** What a run of this bundle costs in its steps: deactivated tools are not billed. */
function componentSum(def: Def): number {
  return def.steps
    .filter((st) => !dead.has(st.capabilitySlug))
    .reduce((sum, st) => sum + (manifests.get(st.capabilitySlug)?.price_cents ?? 0), 0);
}

/**
 * What one run is taken to cost us. This is not the real bill. Few manifests state what a call costs
 * us (external_cost_cents); for a paid step without it, the step's own SELLING PRICE stands in, which
 * is right only as long as each tool itself sells above its cost. A step nobody has given a cost_class
 * has an unknown cost, and no price is above that.
 */
function costToUs(def: Pick<Def, "steps">, known: Pick<typeof manifests, "get"> = manifests): number {
  return def.steps
    .filter((st) => !dead.has(st.capabilitySlug))
    .reduce((sum, st) => {
      const m = known.get(st.capabilitySlug);
      if (/^free_(unlimited|quota)$/.test(m?.cost_class)) return sum + (m!.external_cost_cents ?? 0);
      if (/^paid_/.test(m?.cost_class)) return sum + (m!.external_cost_cents ?? m!.price_cents);
      return Infinity;
    }, 0);
}
const notAboveCost = (defs: Pick<Def, "slug" | "priceCents" | "steps">[]) =>
  defs.filter((s) => !(s.priceCents > costToUs(s))).map((s) => `${s.slug}: price ${s.priceCents}c, costs us ${costToUs(s)}c`);

/**
 * Bundles whose declared componentSumCents is NOT the sum of their live step
 * prices: the figure those rows were seeded with long before this guard (kyc-*,
 * kyb-*, invoice-verify-* and others). Frozen at the value they declare today;
 * the test below fails if one of them changes, and if one now matches (delete
 * its line). Every bundle not listed must declare exactly the sum of its
 * non-deactivated step prices, so a step dropped or a price changed cannot
 * leave the figure behind (ai-act-assess, web3-wallet-identity and
 * company-intelligence-sdr did, before 2026-12-21).
 */
const LEGACY_COMPONENT_SUM: Record<string, number> = {
  "kyc-sweden": 140,
  "kyc-norway": 140,
  "kyc-denmark": 140,
  "kyc-finland": 140,
  "payment-validate": 15,
  "sepa-readiness": 17,
  "verify-us-company": 130,
  "web-extract-clean": 20,
  "email-audit": 16,
  "website-health": 25,
  "competitor-snapshot": 110,
  "website-security-audit": 29,
  "prospect-profile": 140,
  "enhanced-due-diligence": 145,
  "vendor-onboard": 104,
  "defi-protocol-risk": 32,
  "dependency-risk-check": 20,
  "kyb-essentials-se": 120,
  "kyb-essentials-no": 120,
  "kyb-essentials-dk": 120,
  "kyb-essentials-fi": 120,
  "kyb-essentials-uk": 120,
  "kyb-essentials-de": 120,
  "kyb-essentials-nl": 120,
  "kyb-essentials-be": 120,
  "kyb-essentials-at": 120,
  "kyb-essentials-ie": 120,
  "kyb-essentials-es": 120,
  "kyb-essentials-it": 120,
  "kyb-essentials-ch": 120,
  "kyb-essentials-pl": 120,
  "kyb-essentials-pt": 120,
  "kyb-essentials-hr": 120,
  "kyb-essentials-gr": 120,
  "kyb-essentials-us": 100,
  "kyb-essentials-au": 100,
};

describe("bundle catalogue integrity", () => {
  it("declared componentSumCents equals the sum of the live step prices (legacy figures frozen)", () => {
    const wrong: string[] = [];
    for (const s of live) {
      const sum = componentSum(s);
      const legacy = LEGACY_COMPONENT_SUM[s.slug];
      if (legacy === undefined) {
        if (s.componentSumCents !== sum) wrong.push(`${s.slug}: declares ${s.componentSumCents}, live steps sum to ${sum}`);
      } else if (s.componentSumCents !== legacy) {
        wrong.push(`${s.slug}: legacy figure ${legacy} changed to ${s.componentSumCents}; set it to ${sum} and delete its LEGACY_COMPONENT_SUM line`);
      } else if (legacy === sum) {
        wrong.push(`${s.slug}: matches its live sum now, delete its LEGACY_COMPONENT_SUM line`);
      }
    }
    for (const slug of Object.keys(LEGACY_COMPONENT_SUM)) {
      if (!live.some((s) => s.slug === slug)) wrong.push(`${slug}: stale LEGACY_COMPONENT_SUM entry`);
    }
    expect(wrong).toEqual([]);
  });

  it("an example vat_number carries its country prefix, because vat-validate and vat-format-validate read it as given", () => {
    const bare = live
      .filter((s) => s.steps.some((st) => ["vat-validate", "vat-format-validate"].includes(st.capabilitySlug)))
      .filter((s) => typeof (s as any).exampleInput?.vat_number === "string" && !/^[A-Z]{2}/.test((s as any).exampleInput.vat_number))
      .map((s) => s.slug);
    expect(bare).toEqual([]);
  });

  it("covers both definition modules and has unique slugs", () => {
    expect(SOLUTIONS.length).toBeGreaterThan(40);
    expect(buildAllKybSolutions()).toHaveLength(COUNTRIES.length * 3);
    const slugs = all.map((s) => s.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("every step names a capability that has a manifest", () => {
    const missing = all.flatMap((s) =>
      s.steps.filter((st) => !manifests.has(st.capabilitySlug)).map((st) => `${s.slug}: ${st.capabilitySlug}`),
    );
    expect(missing).toEqual([]);
  });

  it("no bundle is priced below the sum of its steps' prices", () => {
    const under = live
      .filter((s) => s.priceCents < componentSum(s))
      .map((s) => `${s.slug}: price ${s.priceCents}c < steps ${componentSum(s)}c`);
    expect(under).toEqual([]);
  });

  it("every bundle costs €0.02 to €49, in whole cents (DEC-20270101-A, number 6)", () => {
    const outside = live
      .filter((s) => !Number.isInteger(s.priceCents) || s.priceCents < PRICE_BAND_MIN_CENTS || s.priceCents > PRICE_BAND_MAX_CENTS)
      .map((s) => `${s.slug}: ${s.priceCents}c`);
    expect(outside).toEqual([]);
    expect([PRICE_BAND_MIN_CENTS, PRICE_BAND_MAX_CENTS]).toEqual([2, 4900]);
  });

  it("every bundle costs more than its steps are taken to cost us (see costToUs), and a planted one that does not is found", () => {
    expect(notAboveCost(live)).toEqual([]);
    const dearest = live.reduce((a, b) => (costToUs(b) > costToUs(a) ? b : a));
    const cost = costToUs(dearest);
    expect(cost).toBeGreaterThan(0);
    expect(notAboveCost([{ ...dearest, priceCents: cost + 1 }])).toEqual([]);
    expect(notAboveCost([{ ...dearest, priceCents: cost }])).toHaveLength(1);
  });

  it("a step without a known cost_class has no known cost, so its bundle fails", () => {
    const steps = [{ capabilitySlug: "a-step", stepOrder: 1, inputMap: {} }];
    const cost = (manifest?: Record<string, unknown>) => costToUs({ steps }, new Map(manifest ? [["a-step", manifest]] : []));
    expect(cost({ cost_class: "free_unlimited", price_cents: 5 })).toBe(0);
    expect(cost({ cost_class: "paid_prepaid", price_cents: 5 })).toBe(5);
    expect(cost({ cost_class: "paid_prepaid", price_cents: 5, external_cost_cents: 2 })).toBe(2);
    for (const unknown of [undefined, { price_cents: 5 }, { price_cents: 5, external_cost_cents: 0 }, { price_cents: 5, cost_class: "free" }]) {
      expect(cost(unknown)).toBe(Infinity);
    }
  });

  it("the component sum a bundle declares never exceeds its price", () => {
    const bad = live.filter((s) => s.componentSumCents > s.priceCents).map((s) => s.slug);
    expect(bad).toEqual([]);
  });

  it("no active bundle calls a deactivated tool; one that does is named in DELISTED_SOLUTIONS", () => {
    const calling = all
      .filter((s) => s.steps.some((st) => dead.has(st.capabilitySlug)))
      .map((s) => s.slug)
      .sort();
    const listedAndDead = calling.filter((slug) => !delisted(slug));
    expect(listedAndDead, "bundles that call a deactivated tool but are still active").toEqual([]);
    // A delisting entry must still be true: otherwise it hides a working bundle.
    const stale = Object.keys(DELISTED_SOLUTIONS).filter((slug) => !calling.includes(slug));
    expect(stale, "DELISTED_SOLUTIONS entries whose bundle no longer calls a deactivated tool").toEqual([]);
    for (const slug of Object.keys(DELISTED_SOLUTIONS)) {
      expect(all.some((s) => s.slug === slug), `${slug} is not a catalogue bundle`).toBe(true);
    }
  });

  it("every step input key is one the step's capability accepts, and every key it requires is mapped", () => {
    const problems: string[] = [];
    for (const s of live) {
      for (const st of s.steps) {
        const schema = manifests.get(st.capabilitySlug)?.input_schema as
          | { properties?: Record<string, unknown>; required?: string[] }
          | undefined;
        if (!schema) continue;
        const accepted = Object.keys(schema.properties ?? {});
        for (const key of Object.keys(st.inputMap)) {
          if (!accepted.includes(key)) {
            problems.push(`${s.slug} step ${st.stepOrder} ${st.capabilitySlug}: maps '${key}', accepts [${accepted.join(", ")}]`);
          }
        }
        for (const req of schema.required ?? []) {
          const excused = REQUIRED_NOT_ENFORCED[st.capabilitySlug]?.some((e) => e.key === req);
          if (!(req in st.inputMap) && !excused) {
            problems.push(`${s.slug} step ${st.stepOrder} ${st.capabilitySlug}: requires '${req}' but does not map it`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("each excused manifest `required` entry is really not enforced by its executor", () => {
    for (const [slug, entries] of Object.entries(REQUIRED_NOT_ENFORCED)) {
      const src = readFileSync(resolve(import.meta.dirname, `../capabilities/${slug}.ts`), "utf8");
      for (const e of entries) {
        expect(src, `${slug}: ${e.why}`).toMatch(e.executorPattern);
        expect(manifests.get(slug)!.input_schema.required).toContain(e.key);
      }
    }
  });

  it("every $input reference is a field the bundle's own input schema declares", () => {
    const problems: string[] = [];
    for (const s of live) {
      const props = Object.keys((s.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
      for (const st of s.steps) {
        for (const [key, ref] of Object.entries(st.inputMap)) {
          const m = /^\$input\.([A-Za-z0-9_]+)/.exec(ref);
          if (m && !props.includes(m[1])) problems.push(`${s.slug} step ${st.stepOrder}: ${key} <- ${ref}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("the first step of a bundle can run from the bundle's required inputs alone", () => {
    const problems: string[] = [];
    for (const s of live) {
      const required = ((s.inputSchema as { required?: string[] }).required ?? []) as string[];
      const first = s.steps.find((st) => st.stepOrder === 1)!;
      const schema = manifests.get(first.capabilitySlug)?.input_schema as { required?: string[] } | undefined;
      for (const req of schema?.required ?? []) {
        const ref = first.inputMap[req];
        const m = ref ? /^\$input\.([A-Za-z0-9_]+)/.exec(ref) : null;
        if (!m || !required.includes(m[1])) {
          problems.push(`${s.slug}: step 1 ${first.capabilitySlug} needs '${req}' (${ref ?? "unmapped"}), bundle requires [${required.join(", ")}]`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("array-typed step inputs are never fed a scalar-typed source (dependency-risk-check regression)", () => {
    const dep = SOLUTIONS.find((s) => s.slug === "dependency-risk-check")!;
    const step = dep.steps.find((st) => st.capabilitySlug === "license-compatibility-check")!;
    expect(manifests.get("license-compatibility-check")!.input_schema.properties.licenses.type).toBe("array");
    expect(step.inputMap.licenses).toBe("$steps[0].license.spdx_list");
    const src = readFileSync(resolve(import.meta.dirname, "../capabilities/package-security-audit.ts"), "utf8");
    expect(src).toMatch(/spdx_list:\s*\[license\]/);
  });
});
