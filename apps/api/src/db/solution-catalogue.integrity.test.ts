import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { DELISTED_SOLUTIONS, SOLUTIONS } from "./solution-catalogue.js";
import { buildAllKybSolutions, COUNTRIES, REGISTER_WITHOUT_VAT } from "./kyb-solution-builders.js";
import { COUNTRY_ID_MAP } from "../capabilities/lib/enrich-company-output.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";

/**
 * Static guard over every sellable bundle: the hand-written ones in
 * solution-catalogue.ts and the 60 generated KYB / invoice ones in
 * kyb-solution-builders.ts, read against the capability manifests and the
 * DEACTIVATED list. It exists because three separate defects of this class
 * reached the live catalogue (Google round-2 audit, 2026-12-21) and none was
 * visible to any test: a bundle sold below the cost of its own steps, a bundle
 * that calls a switched-off tool, and a step input map naming a key the step's
 * capability does not accept, so step 1 failed on every call. Four more were
 * found on 2026-12-24 in bundles that lived only as database rows, which this
 * file cannot read; every bundle on sale belongs in one of the two modules.
 *
 * Pure: reads manifests/*.yaml and the two definition modules. No database,
 * no network.
 */

type Step = {
  capabilitySlug: string;
  stepOrder: number;
  canParallel: boolean;
  parallelGroup: number | null;
  inputMap: Record<string, string>;
};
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
  "kyb-essentials-sg": 105,
  "kyb-complete-sg": 154,
  "invoice-verify-sg": 158,
  "kyc-sweden": 140,
  "kyc-norway": 140,
  "kyc-denmark": 140,
  "kyc-finland": 140,
  "payment-validate": 15,
  "sepa-readiness": 17,
  "verify-us-company": 130,
  "domain-intel": 21,
  "web-extract-clean": 20,
  "email-audit": 16,
  "website-health": 25,
  "competitor-snapshot": 110,
  "vendor-risk-assess": 129,
  "lead-enrich": 46,
  "website-security-audit": 29,
  "prospect-profile": 140,
  "domain-trust": 29,
  "enhanced-due-diligence": 145,
  "vendor-onboard": 104,
  "hr-candidate-screen": 30,
  "defi-risk-check": 43,
  "crypto-counterparty-kyb": 53,
  "token-project-dd": 52,
  "defi-protocol-risk": 32,
  "web3-counterparty-kyb": 49,
  "dependency-risk-check": 20,
  "kyb-essentials-se": 120,
  "kyb-complete-se": 170,
  "invoice-verify-se": 180,
  "kyb-essentials-no": 120,
  "kyb-complete-no": 195,
  "invoice-verify-no": 180,
  "kyb-essentials-dk": 120,
  "kyb-complete-dk": 170,
  "invoice-verify-dk": 180,
  "kyb-essentials-fi": 120,
  "kyb-complete-fi": 170,
  "invoice-verify-fi": 180,
  "kyb-essentials-uk": 120,
  "kyb-complete-uk": 195,
  "invoice-verify-uk": 180,
  "kyb-essentials-de": 120,
  "kyb-complete-de": 195,
  "invoice-verify-de": 180,
  "kyb-essentials-fr": 120,
  "kyb-complete-fr": 195,
  "invoice-verify-fr": 180,
  "kyb-essentials-nl": 120,
  "kyb-complete-nl": 170,
  "invoice-verify-nl": 180,
  "kyb-essentials-be": 120,
  "kyb-complete-be": 170,
  "invoice-verify-be": 180,
  "kyb-essentials-at": 120,
  "kyb-complete-at": 195,
  "invoice-verify-at": 180,
  "kyb-essentials-ie": 120,
  "kyb-complete-ie": 170,
  "invoice-verify-ie": 180,
  "kyb-essentials-es": 120,
  "kyb-complete-es": 195,
  "invoice-verify-es": 180,
  "kyb-essentials-it": 120,
  "kyb-complete-it": 170,
  "invoice-verify-it": 180,
  "kyb-essentials-ch": 120,
  "kyb-complete-ch": 170,
  "invoice-verify-ch": 180,
  "kyb-essentials-pl": 120,
  "kyb-complete-pl": 170,
  "invoice-verify-pl": 180,
  "kyb-essentials-pt": 120,
  "kyb-complete-pt": 170,
  "invoice-verify-pt": 180,
  "kyb-essentials-hr": 120,
  "kyb-complete-hr": 170,
  "invoice-verify-hr": 180,
  "kyb-essentials-gr": 120,
  "kyb-complete-gr": 195,
  "invoice-verify-gr": 180,
  "kyb-essentials-us": 100,
  "kyb-complete-us": 150,
  "invoice-verify-us": 150,
  "kyb-essentials-ca": 100,
  "kyb-complete-ca": 150,
  "invoice-verify-ca": 150,
  "kyb-essentials-au": 100,
  "kyb-complete-au": 150,
  "invoice-verify-au": 150,
};

/** The fields a tool's answer has inside a bundle: its declared ones, and the VAT number the executor derives. */
function resultFields(slug: string): string[] {
  const declared = Object.keys(manifests.get(slug)?.output_schema?.properties ?? {});
  return slug in COUNTRY_ID_MAP ? [...declared, "vat_number"] : declared;
}

/**
 * What is wrong with the `$steps[N].x` references of a bundle. The executor runs
 * the steps of one parallel group at once and a step without a group alone, so a
 * step can only read a step of a group that starts earlier; and it reads a field
 * the earlier tool does not return as nothing.
 */
function badStepReferences(steps: Step[]): { step: Step; key: string; ref: string; problem: string }[] {
  const ordered = [...steps].sort((a, b) => a.stepOrder - b.stepOrder);
  const groups = [...new Set(ordered.map(groupOf))];
  const bad: { step: Step; key: string; ref: string; problem: string }[] = [];
  for (const step of ordered) {
    for (const [key, ref] of Object.entries(step.inputMap)) {
      if (!ref.startsWith("$steps")) continue;
      const m = /^\$steps\[(\d+)\]\.(\w+)/.exec(ref);
      const source = m ? ordered[Number(m[1])] : undefined;
      if (!m || !source) bad.push({ step, key, ref, problem: "names no step of this bundle" });
      else if (groups.indexOf(groupOf(source)) >= groups.indexOf(groupOf(step))) {
        bad.push({ step, key, ref, problem: `reads ${source.capabilitySlug}, which has not finished when this step starts` });
      } else if (!resultFields(source.capabilitySlug).includes(m[2])) {
        bad.push({ step, key, ref, problem: `${source.capabilitySlug} returns no '${m[2]}'` });
      }
    }
  }
  return bad;
}
/** The same grouping as solution-executor.ts. */
const groupOf = (st: Step) => (st.parallelGroup !== null ? `parallel:${st.parallelGroup}` : `seq:${st.stepOrder}`);

/**
 * The one result field that may be missing: the VAT number, in the countries of
 * REGISTER_WITHOUT_VAT. The executor then falls back to the caller's input of the
 * same name, which is what those bundles' input text tells the caller to send.
 */
const readsCallersVatInstead = (def: Def, b: { step: Step; ref: string; problem: string }) =>
  b.step.capabilitySlug === "vat-validate" &&
  b.ref === "$steps[0].vat_number" &&
  b.problem.endsWith("returns no 'vat_number'") &&
  Object.keys(REGISTER_WITHOUT_VAT).some((c) => [`kyb-essentials-${c}`, `kyb-complete-${c}`].includes(def.slug)) &&
  "vat_number" in ((def.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});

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

  it("a step reads an earlier result only from a step that has finished, and only a field that tool returns", () => {
    const problems = live.flatMap((s) =>
      badStepReferences(s.steps)
        .filter((b) => !readsCallersVatInstead(s, b))
        .map((b) => `${s.slug} step ${b.step.stepOrder} ${b.step.capabilitySlug}: ${b.key} <- ${b.ref}: ${b.problem}`),
    );
    expect(problems).toEqual([]);
  });

  it("the reference check sees each kind of mistake", () => {
    const step = (stepOrder: number, capabilitySlug: string, parallelGroup: number | null, inputMap = {}): Step => ({
      stepOrder, capabilitySlug, parallelGroup, inputMap, canParallel: parallelGroup !== null,
    });
    const problems = (steps: Step[]) => badStepReferences(steps).map((b) => b.problem);
    const read = (ref: string) => ({ package_json: ref });
    const repo = (group: number | null, include = {}) => step(1, "github-repo-analyze", group, include);
    expect(problems([repo(null), step(2, "dependency-audit", 1, read("$steps[0].package_json"))])).toEqual([]);
    expect(problems([repo(1), step(2, "dependency-audit", 2, read("$steps[0].package_json"))])).toEqual([]);
    // Same group, a later step, itself, no such step, no such field.
    expect(problems([repo(1), step(2, "dependency-audit", 1, read("$steps[0].package_json"))])[0]).toContain("has not finished");
    expect(problems([step(1, "dependency-audit", null, read("$steps[1].package_json")), step(2, "github-repo-analyze", null)])[0]).toContain("has not finished");
    expect(problems([step(1, "dependency-audit", null, read("$steps[0].ecosystem"))])[0]).toContain("has not finished");
    expect(problems([repo(null), step(2, "dependency-audit", 1, read("$steps[2].package_json"))])[0]).toContain("names no step");
    expect(problems([repo(null), step(2, "dependency-audit", 1, read("$steps[0].package"))])[0]).toContain("returns no 'package'");
    // A later step that joins an early group runs with that group.
    expect(
      problems([step(1, "secret-scan", 1), step(2, "github-repo-analyze", null), step(3, "dependency-audit", 1, read("$steps[1].package_json"))])[0],
    ).toContain("has not finished");
  });

  it("REGISTER_WITHOUT_VAT names exactly the countries whose register answer has no VAT number", () => {
    const without = COUNTRIES.filter((c) => c.isEU && !resultFields(c.companyDataSlug).includes("vat_number")).map((c) => c.code);
    expect(Object.keys(REGISTER_WITHOUT_VAT).sort()).toEqual(without.sort());
  });

  it("the UK bundles say that a UK VAT number cannot be checked, for as long as the UK check refuses", () => {
    const uk = readFileSync(resolve(import.meta.dirname, "../capabilities/lib/vat-providers/hmrc.ts"), "utf8");
    expect(uk, "UK VAT validation now answers: UK_VAT_TEXT in kyb-solution-builders.ts is out of date").toContain("not yet enabled");
    for (const slug of ["kyb-essentials-uk", "kyb-complete-uk"]) {
      const text = (live.find((s) => s.slug === slug)!.inputSchema as any).properties.vat_number.description;
      expect(text, slug).toContain("UK VAT numbers cannot be checked at present");
    }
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
