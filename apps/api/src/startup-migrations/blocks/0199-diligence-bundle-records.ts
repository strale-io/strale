import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0199 — what five bundles say and send about company records
 * (2026-12-24). db/solution-catalogue.ts and db/kyb-solution-builders.ts hold
 * the same values, but reach production only through a manual script.
 *
 *  - enhanced-due-diligence: its texts say when the company register check runs
 *    and when it does not, and the register step also gets the country the buyer
 *    sent, so that the UK tool can refuse another country's number. The owners
 *    step also gets the number of the company that the register step found.
 *  - prospect-profile: its texts say that SEC data comes only for companies
 *    registered with the SEC.
 *  - the three Greek bundles: the example number is a company, not a branch.
 *
 * Only these rows, and only a value that is still the one read from
 * GET /v1/solutions/<slug> on 2026-12-24. The register step is written only while its gate
 * has `without_input` (block 0198), which lets a run without a number go on. The
 * outcome names every value as changed, already so, or left alone. No price.
 *
 * Once only (startup_migration_ledger key and run policy "once"): a value set
 * back on purpose stays. At most eleven values, so not a bulk operation
 * (DEC-20260504-B). Only strings and integers are bound; timestamps are now() (DEC-20260504-A).
 */
export interface Change { slug: string; from: string; to: string }

export const DESCRIPTIONS_0199: readonly Change[] = [
  {
    slug: "enhanced-due-diligence",
    from: "Comprehensive due diligence on a company: registry verification, beneficial ownership, sanctions screening and adverse media analysis. Returns everything a compliance officer needs in one call.",
    to: "Due diligence on a company in one call: beneficial ownership (UK companies), sanctions screening and adverse media analysis. The company register check runs only when you send a UK company number in company_number; without one it does not run, and the answer says so.",
  },
  {
    slug: "prospect-profile",
    from: "Everything your sales agent researches before a call: SEC data, tech stack, web presence, and domain credibility — delivered in seconds.",
    to: "Everything your sales agent researches before a call: tech stack, web presence and domain credibility, plus SEC data when the company is registered with the SEC — delivered in seconds.",
  },
];

export const LONG_DESCRIPTIONS_0199: readonly Change[] = [
  {
    slug: "enhanced-due-diligence",
    from: "Runs a full Enhanced Due Diligence (EDD) workflow: fetches official company registry data, looks up beneficial owners via Companies House for UK companies, screens against international sanctions lists, and searches for adverse media coverage. All steps run in parallel where possible for fast results.",
    to: "Runs an Enhanced Due Diligence (EDD) workflow: looks up beneficial owners via Companies House for UK companies, screens against international sanctions lists, and searches for adverse media coverage. When you send a UK company number, it first fetches the company record from the UK company register. Without one, there is no company record in the answer. All steps run in parallel where possible for fast results.",
  },
  {
    slug: "prospect-profile",
    from: "Given a company name and URL: pulls SEC EDGAR filing data, detects their technology stack, audits their SEO and web presence strength, and scores their domain credibility. The complete pre-call research package that would take a human 30 minutes, delivered to your agent in seconds.",
    to: "Given a company name and URL: detects their technology stack, audits their SEO and web presence strength, scores their domain credibility, and pulls SEC EDGAR filing data when the company is registered with the SEC. Without an SEC record the other three checks still run, the answer names the SEC check as failed, and the price is the same. The complete pre-call research package that would take a human 30 minutes, delivered to your agent in seconds.",
  },
];

export const AGENT_DESCRIPTIONS_0199: readonly Change[] = [
  {
    slug: "enhanced-due-diligence",
    from: "full company due diligence, EDD check, enhanced due diligence company, KYC AML company check, compliance screening company, beneficial ownership sanctions adverse media",
    to: "company due diligence, EDD check, enhanced due diligence company, KYC AML company check, compliance screening company, beneficial ownership sanctions adverse media",
  },
];

export const NUMBER_FIELD_0199: Change = {
  slug: "enhanced-due-diligence",
  from: "Company registration number (optional)",
  to: "UK company number (optional). The company register check runs only when you send it.",
};

export const REGISTER_INPUT_0199 = {
  slug: "enhanced-due-diligence",
  step: "register",
  capability: "uk-company-data",
  from: { company_number: "$input.company_number" },
  to: { company_number: "$input.company_number", country_code: "$input.country_code" },
};
export const OWNERS_INPUT_0199 = {
  slug: "enhanced-due-diligence",
  step: "owners",
  capability: "beneficial-ownership-lookup",
  from: { company_name: "$input.company_name", jurisdiction: "$input.country_code" },
  to: { company_name: "$input.company_name", jurisdiction: "$input.country_code", company_number: "$steps[0].company_number" },
};

/** From a branch of a bank to HELLENiQ ENERGY Holdings S.A., the listed parent company. */
export const GREEK_EXAMPLES_0199: readonly Change[] = ["kyb-essentials-gr", "kyb-complete-gr", "invoice-verify-gr"]
  .map((slug) => ({ slug, from: "000237954001", to: "296601000" }));

/** Block label and startup_migration_ledger key. */
const BLOCK = "0199_diligenceBundleRecords";
export const LEDGER_KEY_0199 = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0199_diligenceBundleRecords(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);

  const prior = rowsOf(
    await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${BLOCK}`),
  );
  if (prior.length > 0) {
    return {
      block: BLOCK,
      outcome: "no change (already applied once; a value that was changed since is not put back)",
      rows_affected: 0,
      duration_ms: Date.now() - startedAt,
    };
  }

  const changed: string[] = [];
  const already: string[] = [];
  const left: string[] = [];
  /** `update` returns the row it wrote; `current` returns a row when the new value is there. */
  const write = async (label: string, update: ReturnType<typeof sql>, current: ReturnType<typeof sql>) => {
    if (rowsOf(await tx.execute(update)).length > 0) changed.push(label);
    else (rowsOf(await tx.execute(current)).length > 0 ? already : left).push(label);
  };

  for (const { slug, from, to } of DESCRIPTIONS_0199) {
    await write(
      `${slug} description`,
      sql`UPDATE solutions SET description = ${to}, updated_at = now() WHERE slug = ${slug} AND description = ${from} RETURNING slug`,
      sql`SELECT slug FROM solutions WHERE slug = ${slug} AND description = ${to}`,
    );
  }
  for (const { slug, from, to } of LONG_DESCRIPTIONS_0199) {
    await write(
      `${slug} long description`,
      sql`UPDATE solutions SET long_description = ${to}, updated_at = now() WHERE slug = ${slug} AND long_description = ${from} RETURNING slug`,
      sql`SELECT slug FROM solutions WHERE slug = ${slug} AND long_description = ${to}`,
    );
  }
  for (const { slug, from, to } of AGENT_DESCRIPTIONS_0199) {
    await write(
      `${slug} agent description`,
      sql`UPDATE solutions SET agent_description = ${to}, updated_at = now() WHERE slug = ${slug} AND agent_description = ${from} RETURNING slug`,
      sql`SELECT slug FROM solutions WHERE slug = ${slug} AND agent_description = ${to}`,
    );
  }

  const number = NUMBER_FIELD_0199;
  await write(
    `${number.slug} company_number text`,
    sql`UPDATE solutions
           SET input_schema = jsonb_set(input_schema, '{properties,company_number,description}', to_jsonb(${number.to}::text)), updated_at = now()
         WHERE slug = ${number.slug}
           AND input_schema #>> '{properties,company_number,description}' = ${number.from}
        RETURNING slug`,
    sql`SELECT slug FROM solutions
         WHERE slug = ${number.slug} AND input_schema #>> '{properties,company_number,description}' = ${number.to}`,
  );

  for (const input of [REGISTER_INPUT_0199, OWNERS_INPUT_0199]) {
    const mayRunWithout = input === REGISTER_INPUT_0199 ? sql`AND st.gate_condition ->> 'without_input' IS NOT NULL` : sql``;
    // ::text first, so no driver encodes the JSON a second time.
    await write(
      `${input.slug} ${input.step} step input`,
      sql`UPDATE solution_steps AS st
             SET input_map = ${JSON.stringify(input.to)}::text::jsonb
            FROM solutions AS s
           WHERE st.solution_id = s.id
             AND s.slug = ${input.slug}
             AND st.capability_slug = ${input.capability}
             AND st.input_map = ${JSON.stringify(input.from)}::text::jsonb
             ${mayRunWithout}
          RETURNING s.slug`,
      sql`SELECT s.slug FROM solution_steps AS st JOIN solutions AS s ON s.id = st.solution_id
           WHERE s.slug = ${input.slug} AND st.capability_slug = ${input.capability}
             AND st.input_map = ${JSON.stringify(input.to)}::text::jsonb`,
    );
  }

  for (const { slug, from, to } of GREEK_EXAMPLES_0199) {
    await write(
      `${slug} example`,
      sql`UPDATE solutions
             SET example_input = jsonb_set(example_input, '{gemi_number}', to_jsonb(${to}::text)), updated_at = now()
           WHERE slug = ${slug} AND example_input ->> 'gemi_number' = ${from}
          RETURNING slug`,
      sql`SELECT slug FROM solutions WHERE slug = ${slug} AND example_input ->> 'gemi_number' = ${to}`,
    );
  }

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${changed.length}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return {
    block: BLOCK,
    outcome:
      `changed: ${changed.join(", ") || "nothing"}` +
      (already.length ? `; already so: ${already.join(", ")}` : "") +
      (left.length ? `; left alone (absent, or not as expected): ${left.join(", ")}` : ""),
    rows_affected: changed.length,
    duration_ms: Date.now() - startedAt,
  };
}
