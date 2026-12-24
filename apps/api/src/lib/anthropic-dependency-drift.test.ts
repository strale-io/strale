import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { PROVIDERS } from "./dependency-manifest.js";

const CAPABILITIES_DIR = resolve(import.meta.dirname, "../capabilities");
const sourcesIn = (dir: string) =>
  readdirSync(dir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => ({ name: name.slice(0, -3), source: readFileSync(resolve(dir, name), "utf8") }));

const EXTRACTORS = ["extractCompanyFromText", "extractCompanyName"];
const callsAny = (source: string, names: string[]) => names.some((name) => new RegExp(`\\b${name}\\s*\\(`).test(source));

/**
 * Functions in capabilities/lib that pass a call on to a model extractor
 * (companyNameInText), by file. Found in the source, not listed here, so that
 * a tool stays in sight when its model call moves into a shared helper. Per
 * function: another export of the same file may use no model.
 */
function modelHelpers(files: Array<{ name: string; source: string }>): Map<string, string[]> {
  const helpers = new Map<string, string[]>();
  for (const { name, source } of files) {
    if (name === "browserless-extract") continue;
    const names = source.split(/^(?=export )/m)
      .filter((part) => callsAny(part, EXTRACTORS))
      .flatMap((part) => /^export (?:async )?(?:function|const) (\w+)/.exec(part)?.[1] ?? []);
    if (names.length > 0) helpers.set(name, names);
  }
  return helpers;
}

function usesModel(source: string, helpers: Map<string, string[]>): boolean {
  return source.includes("createAnthropicClient") || (
    source.includes("./lib/browserless-extract.js") && EXTRACTORS.some((name) => source.includes(name))
  ) || [...helpers].some(([file, names]) => source.includes(`./lib/${file}.js`) && callsAny(source, names));
}

const helpers = modelHelpers(sourcesIn(resolve(CAPABILITIES_DIR, "lib")));

/** Tools that call the model without an inventory row, and rows whose tool does not call it. */
function drift(tools: Array<{ name: string; source: string }>, inventoried: Set<string>) {
  const consumers = tools.filter((tool) => usesModel(tool.source, helpers)).map((tool) => tool.name).sort();
  return {
    missing: consumers.filter((slug) => !inventoried.has(slug)),
    stale: [...inventoried].filter((slug) => !consumers.includes(slug)).sort(),
  };
}

describe("Anthropic dependency inventory", () => {
  const provider = PROVIDERS.find((item) => item.name === "anthropic");
  const inventoried = new Set([
    ...(provider?.capabilities ?? []),
    ...(provider?.fallbackCapabilities ?? []),
  ]);
  const tools = sourcesIn(CAPABILITIES_DIR);

  it("exactly matches direct clients and Anthropic-backed extraction helpers", () => {
    expect(drift(tools, inventoried)).toEqual({ missing: [], stale: [] });
  });

  it("sees the model call inside the shared company-name helper, and only there", () => {
    expect(helpers.get("company-name-input")).toEqual(["companyNameInText"]);
    const tool = (called: string) => ({
      name: "made-up-company-data",
      source: `import { ${called} } from "./lib/company-name-input.js";\nconst name = await ${called}(text);`,
    });
    expect(drift([...tools, tool("companyNameInText")], inventoried).missing).toEqual(["made-up-company-data"]);
    expect(drift([...tools, tool("plainCompanyName")], inventoried).missing).toEqual([]);
  });

  it.each(["danish-company-data", "estonian-company-data", "norwegian-company-data", "us-company-data"])(
    "reports %s when it calls the helper without an inventory row",
    (slug) => {
      const without = new Set([...inventoried].filter((other) => other !== slug));
      expect(drift(tools, without).missing).toEqual([slug]);
    },
  );
});
