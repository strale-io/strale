// The catalogue for a throwaway verify database, straight from manifests/*.yaml. Runs no capability
// and creates no test suites. Usage (with --import tsx):
//   node scripts/verify/seed.mjs <database URL on this machine> [bundles]
// Without `bundles`: the tools, into an empty database. With it, once the API has booted and
// src/db/seed-solutions.ts has run: the KYB bundles, and the state a site build needs.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres from "postgres";
import yaml from "js-yaml";
import { requireInputs } from "../require-inputs.mjs";

const url = new URL(process.argv[2] ?? "");
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.searchParams.has("host") || url.pathname !== "/strale_verify_test") {
  throw new Error("seed: only strale_verify_test on localhost");
}
const db = postgres(url.href, { max: 1 });
try {
  await (process.argv[3] === "bundles" ? bundles() : tools());
} finally {
  await db.end();
}

async function tools() {
  const dir = resolve(import.meta.dirname, "../../manifests");
  const files = requireInputs(readdirSync(dir).filter((f) => f.endsWith(".yaml")), "verify seed: manifests/*.yaml");
  for (const file of files) {
    const m = yaml.load(readFileSync(resolve(dir, file), "utf8"));
    await db`INSERT INTO capabilities ${db({
      slug: m.slug, name: m.name, description: m.description, category: m.category,
      input_schema: db.json(m.input_schema ?? {}), output_schema: db.json(m.output_schema ?? {}),
      output_field_reliability: db.json(m.output_field_reliability ?? {}),
      price_cents: m.price_cents, transparency_tag: m.transparency_tag, data_source: m.data_source ?? null,
      geography: m.geography ?? null, freshness_category: m.freshness_category ?? null,
      maintenance_class: m.maintenance_class, avg_latency_ms: m.avg_latency_ms ?? null,
      processes_personal_data: m.processes_personal_data ?? false,
      personal_data_categories: m.personal_data_categories ?? [],
      gdpr_art_22_classification: m.gdpr_art_22_classification ?? "data_lookup",
      cost_class: m.cost_class ?? null, quota_window: m.quota_window ?? null,
      quota_cap: m.quota_cap ?? null, quota_reset_dom: m.quota_reset_dom ?? null,
      is_free_tier: m.is_free_tier ?? false, x402_enabled: true, is_active: true,
      visible: m.visible ?? true, marketplace_eligible: m.marketplace_eligible ?? true,
      lifecycle_state: m.lifecycle_state ?? "active",
    })}`;
  }
  console.log(`verify seed: ${files.length} catalogue rows`);
}

async function bundles() {
  // Block 0111 replays a historical snapshot on an empty database: german-company-data suspended for
  // an exhausted vendor allowance. A website guide names that tool, so the site build would fail.
  // With no key here, the hourly balance check would suspend it again, hence the two deletes.
  await db`UPDATE capabilities c SET lifecycle_state = s.previous_lifecycle_state, visible = s.previous_visible,
      x402_enabled = s.previous_x402_enabled, deactivation_reason = NULL
    FROM vendor_capability_suspensions s WHERE c.slug = s.capability_slug AND s.provider_name = 'openregister'`;
  await db`DELETE FROM vendor_capability_suspensions WHERE provider_name = 'openregister'`;
  await db`DELETE FROM vendor_capability_dependencies WHERE provider_name = 'openregister'`;

  // The KYB bundles' own seeder writes only with a founder grant; this takes its pure definitions.
  const { buildAllKybSolutions } = await import("../../apps/api/src/db/kyb-solution-builders.ts");
  const known = new Set((await db`SELECT slug FROM capabilities`).map((r) => r.slug));
  for (const s of buildAllKybSolutions()) {
    if (!s.steps.every((st) => known.has(st.capabilitySlug))) continue;
    const [row] = await db`INSERT INTO solutions ${db({
      slug: s.slug, name: s.name, marketing_name: s.marketingName, description: s.description,
      long_description: s.longDescription ?? null, agent_description: s.agentDescription ?? null,
      category: s.category, price_cents: s.priceCents, component_sum_cents: s.componentSumCents,
      value_tier: s.valueTier, maintenance_level: s.maintenanceLevel, geography: s.geography,
      target_audience: s.targetAudience, transparency_tag: s.transparencyTag,
      extends_with: db.json(s.extendsWith), input_schema: db.json(s.inputSchema),
      example_input: s.exampleInput ? db.json(s.exampleInput) : null,
    })} ON CONFLICT (slug) DO NOTHING RETURNING id`;
    if (!row) continue;
    for (const st of s.steps) {
      await db`INSERT INTO solution_steps ${db({
        solution_id: row.id, capability_slug: st.capabilitySlug, step_order: st.stepOrder,
        can_parallel: st.canParallel, parallel_group: st.parallelGroup,
        input_map: db.json(st.inputMap), gate_condition: st.gateCondition ? db.json(st.gateCondition) : null,
      })}`;
    }
  }
  // The seeder's quality gate wants a recent test pass, and nothing is tested here: put back the
  // bundles whose tools are all on sale, and sell the active ones over x402 as well.
  const { wasDeactivatedDeliberately } = await import("../../apps/api/src/lib/solution-activation.ts");
  const off = await db`SELECT s.id, s.deactivation_reason FROM solutions s WHERE NOT s.is_active
    AND NOT EXISTS (SELECT 1 FROM solution_steps st JOIN capabilities c ON c.slug = st.capability_slug
      WHERE st.solution_id = s.id AND NOT (c.is_active AND c.visible))`;
  for (const s of off) {
    if (wasDeactivatedDeliberately(s.deactivation_reason)) continue;
    await db`UPDATE solutions SET is_active = true WHERE id = ${s.id}`;
  }
  await db`UPDATE solutions SET x402_enabled = true WHERE is_active`;
  const [{ count }] = await db`SELECT count(*)::int AS count FROM solutions WHERE is_active`;
  console.log(`verify seed: ${count} bundles on sale`);
}
