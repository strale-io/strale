---
status: active
authority_active: true
adopted_by: DEC-20261221-D
moved_from: "CLAUDE.md heading: Adding New Capabilities (MANDATORY PIPELINE)"
moved_at: 2026-12-21
---

# Adding New Capabilities (MANDATORY PIPELINE)

> **Authoritative text.** Moved from `CLAUDE.md` when the entrypoints were
> shortened (DEC-20261024-A step 3, DEC-20261221-D). Change it here; the reading map in
> `AGENTS.md` sends sessions to this file.
> The template that followed is now in `MANIFEST_TEMPLATE.md`; the rest is unchanged.

**All new capabilities MUST go through the manifest-driven pipeline.** (The historical seed.ts file was deleted in PR #79; it duplicated manifest content and only generated 2 of 5 required test types via its onboarding hook. The canonical pipeline is `apps/api/scripts/onboard.ts` — it generates all 5 test types and is the only sanctioned path for capability creation.)

The `/onboard-capability` skill (`.claude/skills/onboard-capability/SKILL.md`) walks this pipeline and the Capability Onboarding Protocol step by step.

#### Recommended workflow (--discover):

1. **Write the executor** at `apps/api/src/capabilities/{slug}.ts`
   - Register via `registerCapability(slug, handler)`
   - Handler returns `{ output, provenance: { source, fetched_at } }`
   - All external calls must have `AbortSignal.timeout()`
   - Errors must be structured, never raw HTML or stack traces

2. **Auto-registered** — executors are auto-imported at startup by `src/capabilities/auto-register.ts`. No manual import in `app.ts` needed.

3. **Create minimal manifest** at `manifests/{slug}.yaml`
   Required fields:
   - `slug`, `name`, `description`, `category`, `price_cents`, `input_schema`, `output_schema`, `maintenance_class`
   - `data_source`, `data_source_type`, `transparency_tag`, `freshness_category`
   - `test_fixtures.health_check_input` — simple input that always works
   - `limitations` — at least 1 (every capability has limitations)
   **No need to write `expected_fields` or `output_field_reliability` — the pipeline generates them. `input_schema`, `output_schema` and `maintenance_class` are required (see `MANIFEST_TEMPLATE.md`).**

4. **Run the pipeline with --discover:**
   `cd apps/api && npx tsx scripts/onboard.ts --discover --manifest ../../manifests/{slug}.yaml`
   The pipeline:
   - Executes the capability with health_check_input
   - Auto-generates expected_fields from the actual output
   - Auto-generates output_field_reliability (all fields marked guaranteed initially)
   - Writes the updated manifest back to disk
   - Generates all 5 test types (known_answer, schema_check, negative, edge_case, dependency_health)
   - Verifies the known_answer test passes against live output

5. **Review:** Check the auto-generated expected_fields in the manifest. Adjust reliability levels (guaranteed/common/rare) as needed.

6. **Verify:** `npx tsx scripts/smoke-test.ts --slug {slug}`

#### Pipeline flags:
```
--manifest <path>    Path to YAML manifest (required)
--dry-run            Preview without inserting to DB
--backfill           Update existing capability (add missing tests, update fixtures)
--discover           Auto-generate expected_fields from live execution output
--fix                Auto-correct high-confidence fixture mismatches (field name typos, case, type coercion)
--strict             Abort if execute-and-verify fails
```

Combine flags for existing capabilities: `--backfill --discover --fix`

#### For backfilling existing capabilities:
`cd apps/api && npx tsx scripts/onboard.ts --manifest ../../manifests/{slug}.yaml --backfill`
Skips capability creation, adds only missing test types, updates field reliability + limitations.

Use `--backfill --discover --fix` to auto-correct fixture mismatches on existing capabilities.

#### Field reliability rules:
- `guaranteed` — always present in successful responses. Safe to assert on.
- `common` — usually present, may be absent for some inputs.
- `rare` — only present for specific inputs.

On a `common` or `rare` field the runner excuses presence and type checks. A check by value in
the known answer is always held, absence included, so assert one only where that input returns it.

Discovery writes known_answer assertions for `guaranteed` fields only. This prevents the "expected non-null on optional field" problem that broke 8 EU registries.

#### What the pipeline does NOT do (human must provide):
- The known_answer test input (a real entity you've verified works)
- Field reliability annotations (which fields are truly guaranteed)
- Limitations (honest assessment of coverage gaps)
- The executor code itself

Everything else is auto-generated. This is how the platform scales to third-party providers.

#### Manifest template

The full template is in `MANIFEST_TEMPLATE.md`.
