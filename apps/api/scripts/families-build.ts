/**
 * Writes the manifests of family tools, and the two registers a new tool must
 * be on, from the settings files. Never edit what it writes.
 *
 *   npm run families:build               write everything that follows from the settings
 *   npm run families:check               fail when a file is not what the settings say
 *
 * A bad settings file is refused with its problems and gets no manifest; the
 * other tools are still written, and the run ends red.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { familyExecutor, familyNames, loadSource, loadTool, toolFiles, type FamilyTool } from "../src/families/registry.js";
import { loadRecording, replay, type Recording } from "../src/families/recordings.js";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const TERMS = "apps/api/src/lib/vendor-terms.data.json";
const PENDING = "docs/release/pending-tool-releases.yaml";
const PACKAGED = "packages/strale-capabilities/capabilities.json";

/**
 * The known answer as the scheduled test checks it. Statistics are revised, so
 * the figure may move a tenth; the gate holds the recorded answer to the exact
 * figure. Zero, another unit and most wrong codes still fail here.
 */
function knownAnswer(answer: FamilyTool["settings"]["known_answers"][number]) {
  const { value, unit, period, place_name } = answer.expect;
  const room = Math.abs(value) / 10;
  const round = (n: number) => Number(n.toPrecision(6));
  return {
    input: answer.input,
    expected_fields: [
      { field: "value", operator: "gt", value: round(value - room), reliability: "guaranteed" },
      { field: "value", operator: "lt", value: round(value + room), reliability: "guaranteed" },
      { field: "unit", operator: "equals", value: unit, reliability: "guaranteed" },
      { field: "period", operator: "equals", value: period, reliability: "guaranteed" },
      { field: "place_name", operator: "equals", value: place_name, reliability: "guaranteed" },
      { field: "licence_note", operator: "not_null", reliability: "guaranteed" },
    ],
  };
}

export async function buildManifest(tool: FamilyTool, recording: Recording): Promise<string> {
  const { settings, source, engine, config } = tool;
  const { limitations, external_cost_cents, ...shared } = source.manifest;
  const output = engine.outputSchema(config, tool.facts) as { properties: Record<string, unknown> };
  const guaranteed = new Set(engine.guaranteed(config));
  // The example is the tool's own answer to its first known question.
  const example = (await familyExecutor(tool, replay(source, recording).fetch)(settings.known_answers[0].input)).output;
  if ("as_of" in example) example.as_of = recording.recorded_at;
  const manifest = {
    slug: settings.slug,
    family: tool.family,
    engine: settings.engine,
    settings_fingerprint: tool.fingerprint,
    name: settings.name,
    description: tool.wording.description,
    search_tags: settings.search_tags,
    price_cents: settings.price_cents,
    external_cost_cents,
    is_free_tier: false,
    ...shared,
    input_schema: engine.inputSchema(config, tool.facts),
    output_schema: { ...output, example },
    test_fixtures: {
      known_answer: settings.known_answers.map(knownAnswer),
      health_check_input: settings.known_answers[0].input,
    },
    output_field_reliability: Object.fromEntries(Object.keys(output.properties).map((f) => [f, guaranteed.has(f) ? "guaranteed" : "common"])),
    limitations: [...limitations, ...(settings.limitations ?? []).map(({ source_says: _, ...shown }) => shown)],
  };
  return `# Written by npm run families:build from apps/api/src/families/${tool.family}/tools/${settings.slug}.yaml.\n# Do not edit: change the settings file and build again.\n${yaml.dump(manifest, { lineWidth: 120, noRefs: true })}`;
}

export interface Plan {
  /** path → text, for every file that follows from the settings. */
  files: Map<string, string>;
  /** One line per tool that was refused. */
  refused: string[];
}

/** Adds slugs to one vendor's list, leaving every other character of the hand-written register alone. */
export function listOnTerms(text: string, vendor: string, slug: string): string {
  const record = (JSON.parse(text) as Array<{ vendor: string; capabilities: string[] }>).find((r) => r.vendor === vendor);
  if (!record || record.capabilities.includes(slug)) return text;
  const from = text.indexOf(`"vendor": ${JSON.stringify(vendor)}`);
  const end = text.indexOf("]", text.indexOf('"capabilities": [', from));
  return `${text.slice(0, end).trimEnd()},\n      ${JSON.stringify(slug)}\n    ${text.slice(end)}`;
}

/** What the generated files should be. `skip` leaves a tool out, for a batch where the gate turned it down. */
export async function plan(root = ROOT, skip: ReadonlySet<string> = new Set()): Promise<Plan> {
  const dir = join(root, "apps/api/src/families");
  const files = new Map<string, string>();
  const refused: string[] = [];
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  let terms = read(TERMS);
  let pending = read(PENDING);
  const listed = new Set((yaml.load(pending) as { tools: Array<{ slug: string }> }).tools.map((t) => t.slug));
  const packaged = new Set((JSON.parse(read(PACKAGED)) as { capabilities: Array<{ slug: string }> }).capabilities.map((c) => c.slug));

  for (const family of familyNames(dir)) {
    const source = loadSource(family, dir);
    for (const file of toolFiles(family, dir)) {
      const slug = file.replace(/\.yaml$/, "");
      if (skip.has(slug)) continue;
      try {
        const tool = loadTool(family, slug, dir, source);
        files.set(`manifests/${slug}.yaml`, await buildManifest(tool, loadRecording(family, slug, dir)!));
        terms = listOnTerms(terms, source.terms_record, slug);
        if (!packaged.has(slug) && !listed.has(slug)) pending = `${pending.trimEnd()}\n  - slug: ${slug}\n    needs: [strale-capabilities]\n`;
      } catch (err) {
        refused.push(`${family}/tools/${file}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  if (files.size) {
    files.set(TERMS, terms);
    files.set(PENDING, pending);
  }
  return { files, refused };
}

/** Manifests that say they belong to a family but follow from no settings file. */
export function orphans(files: Map<string, string>, root = ROOT): string[] {
  return readdirSync(join(root, "manifests")).filter((f) => f.endsWith(".yaml")).map((f) => `manifests/${f}`)
    .filter((path) => !files.has(path) && /^family:/m.test(readFileSync(join(root, path), "utf8")));
}

export async function main(args: string[], root = ROOT, skip?: ReadonlySet<string>): Promise<{ ok: boolean; lines: string[] }> {
  const { files, refused } = await plan(root, skip);
  const lines = refused.map((r) => `REFUSED ${r}`);
  const wrong = [...files].filter(([path, text]) => !existsSync(join(root, path)) || readFileSync(join(root, path), "utf8") !== text);
  const left = orphans(files, root);
  lines.push(...left.map((path) => `FAIL ${path}: names a family but has no valid settings file`));
  if (args.includes("--check")) {
    lines.push(...wrong.map(([path]) => `FAIL ${path}: is not what the settings say. Do not edit it by hand; run npm run families:build`));
    lines.push(`families: ${[...files.keys()].filter((p) => p.startsWith("manifests/")).length} tools, ${lines.length} problem${lines.length === 1 ? "" : "s"}`);
    return { ok: !refused.length && !wrong.length && !left.length, lines };
  }
  for (const [path, text] of wrong) { writeFileSync(join(root, path), text); lines.push(`wrote ${path}`); }
  return { ok: !refused.length && !left.length, lines: [...lines, `families: ${wrong.length} files written`] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { ok, lines } = await main(process.argv.slice(2));
  console.log(lines.join("\n"));
  // The app's shared modules may hold timers open.
  process.exit(ok ? 0 : 1);
}
