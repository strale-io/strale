import { config } from "dotenv";
import { resolve } from "node:path";
config({ path: resolve(import.meta.dirname, "../../../.env") });

import postgres from "postgres";

async function main() {
  const sql = postgres(process.env.DATABASE_URL!);
  const rows = await sql<{ slug: string; output_schema: any }[]>`
    SELECT slug, output_schema FROM capabilities WHERE is_active = true`;
  let corrupted = 0;
  let healthy = 0;
  let empty = 0;
  const bad: string[] = [];
  for (const r of rows) {
    const s = r.output_schema;
    if (!s) { empty++; continue; }
    if (typeof s === "object" && !Array.isArray(s)) {
      if ("type" in s || "properties" in s) { healthy++; continue; }
      // likely char-indexed
      if ("0" in s && "1" in s) { corrupted++; bad.push(r.slug); continue; }
      empty++;
    }
  }
  console.log(`healthy: ${healthy}`);
  console.log(`corrupted (char-indexed): ${corrupted}`);
  console.log(`empty/other: ${empty}`);
  console.log(`sample corrupted: ${bad.slice(0, 20).join(", ")}`);
  await sql.end();
  // Weekly-drift gate (Phase 2 T2.2, 2026-08-17): a char-indexed
  // output_schema ({"0":"{","1":"\"",...}) means a JS string got
  // JSON.stringify'd twice somewhere on the write path — the column looks
  // populated but is useless to every reader. Fail so the weekly sweep
  // surfaces it instead of it sitting silent.
  if (corrupted > 0) {
    console.error(`\n${corrupted} capability(ies) have corrupted (char-indexed) output_schema.`);
    process.exit(1);
  }
}
// One sanitized line only: the weekly workflow tees this output into a public
// issue, and a raw postgres error can carry connection or query detail.
main().catch((e) => {
  const code = e && typeof e === "object" && "code" in e ? String((e as { code?: unknown }).code) : "unknown";
  const name = e instanceof Error ? e.name : "Error";
  console.error(`check-output-schema failed: ${name} (code ${code}); details withheld, see the workflow run logs.`);
  process.exit(1);
});
