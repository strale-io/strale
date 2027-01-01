/**
 * Which engines exist, and how a settings file becomes a tool.
 *
 * A family tool is registered like any other, so charging, source stamps and
 * "no charge on failure" are the ones in capabilities/index.ts. Nothing here
 * lists or prices anything: a tool is sold only through its manifest.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import yaml from "js-yaml";
import { registerCapability, type CapabilityExecutor } from "../capabilities/index.js";
import { registerFreeUpstream } from "../lib/free-upstreams.js";
import { eurostatEngine } from "./eurostat/engine.js";
import { fingerprint, problems, SourceSchema, ToolSchema, type FamilySource, type ToolSettings } from "./settings.js";
import { createSourceFetch } from "./source-fetch.js";
import type { FamilyEngine, SourceFetch } from "./types.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each engine has its own settings type, checked by its own schema.
export const ENGINES: Readonly<Record<string, FamilyEngine<any>>> = { eurostat: eurostatEngine };

/** Settings are read from the source tree, which the image carries, because the compiler copies no YAML. Works from src/ and dist/. */
export const FAMILIES_DIR = resolve(import.meta.dirname, "..", "..", "src", "families");

export interface FamilyTool {
  family: string;
  engine: FamilyEngine<unknown>;
  source: FamilySource;
  settings: ToolSettings;
  config: unknown;
  fingerprint: string;
}

/** The families that have a folder and an engine. */
export const familyNames = (dir = FAMILIES_DIR): string[] => Object.keys(ENGINES).filter((f) => existsSync(join(dir, f)));

export function loadSource(family: string, dir = FAMILIES_DIR): FamilySource {
  const read = SourceSchema.safeParse(yaml.load(readFileSync(join(dir, family, "source.yaml"), "utf8")));
  if (!read.success) throw new Error(`${family}/source.yaml: ${problems(read.error)}`);
  return read.data;
}

export function toolFiles(family: string, dir = FAMILIES_DIR): string[] {
  const tools = join(dir, family, "tools");
  return existsSync(tools) ? readdirSync(tools).filter((f) => f.endsWith(".yaml")).sort() : [];
}

/** Read and check one settings file. Throws with every problem in it. */
export function parseTool(family: string, slug: string, text: string, source: FamilySource): FamilyTool {
  const engine = Object.hasOwn(ENGINES, family) ? ENGINES[family] : undefined;
  if (!engine) throw new Error(`no engine for family "${family}"`);
  const read = ToolSchema.safeParse(yaml.load(text));
  if (!read.success) throw new Error(problems(read.error));
  const settings = read.data;
  if (settings.slug !== slug) throw new Error(`slug "${settings.slug}" is not the file name`);
  if (settings.engine !== `${engine.id}@${engine.version}`) throw new Error(`settings were proven on ${settings.engine}, and the engine is ${engine.id}@${engine.version}`);
  const config = engine.config.safeParse(settings.config);
  if (!config.success) throw new Error(`config ${problems(config.error)}`);
  return { family, engine, source, settings, config: config.data, fingerprint: fingerprint(text) };
}

export function loadTool(family: string, slug: string, dir = FAMILIES_DIR, source = loadSource(family, dir)): FamilyTool {
  return parseTool(family, slug, readFileSync(join(dir, family, "tools", `${slug}.yaml`), "utf8"), source);
}

export const familyExecutor = (tool: FamilyTool, fetch: SourceFetch): CapabilityExecutor =>
  (input) => tool.engine.run(tool.config, input, { fetch });

const fetches = new Map<string, SourceFetch>();
/** One fetch per source, so all its tools share one rate limit and one breaker. */
function sharedFetch(source: FamilySource): SourceFetch {
  const fetch = fetches.get(source.id) ?? createSourceFetch(source);
  fetches.set(source.id, fetch);
  return fetch;
}

/** The manifest fields that tie a manifest to the settings it was written from. */
export interface FamilyManifestFields { family?: unknown; engine?: unknown; settings_fingerprint?: unknown }

/**
 * Register the tool a family manifest describes. Throws, registering nothing,
 * when the settings are bad or are not the ones the manifest was written from:
 * what the catalogue promises and what the engine does must be the same thing.
 */
export function registerFamilyTool(slug: string, manifest: FamilyManifestFields, dir = FAMILIES_DIR): void {
  if (typeof manifest.family !== "string" || !Object.hasOwn(ENGINES, manifest.family)) throw new Error(`no engine for family ${JSON.stringify(manifest.family)}`);
  const tool = loadTool(manifest.family, slug, dir);
  if (manifest.engine !== tool.settings.engine || manifest.settings_fingerprint !== tool.fingerprint) {
    throw new Error("the manifest was written from other settings; run npm run families:build");
  }
  if (tool.source.manifest.external_cost_cents === 0) registerFreeUpstream(slug, tool.source.name);
  registerCapability(slug, familyExecutor(tool, sharedFetch(tool.source)));
}
