/**
 * Bundles the tools: `npm run build` for all of them, `npm run build -- <name>`
 * for one. Each gets a folder of its own, dist/<name>/, with everything from
 * this repository in it and a package.json that names only the npm packages it
 * uses, at the versions in package-lock.json.
 */
import { build } from "esbuild";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { join } from "node:path";
import { API_SRC, APIFY_ROOT, esbuildSwaps, FORBIDDEN, REPO_ROOT } from "./swaps.mjs";

/** Scripts that run in a thread or process of their own, started by the file on the left when it is in the bundle. */
const WORKERS = {
  "apps/api/src/capabilities/lib/readability-convert.ts": { "readability-worker": join(API_SRC, "capabilities/lib/readability-worker.ts") },
  "apify/core/swaps/lighthouse-engine.ts": { "lighthouse-worker": join(API_SRC, "capabilities/lib/lighthouse/worker.ts") },
};

export const toolNames = () => readdirSync(join(APIFY_ROOT, "tools")).filter((name) => existsSync(join(APIFY_ROOT, "tools", name, "tool.ts")));

const packageOf = (specifier) => specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");

async function bundle(options) {
  const { metafile } = await build({
    absWorkingDir: REPO_ROOT,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    packages: "external",
    plugins: [esbuildSwaps],
    // Written here, so the bundle does not depend on which tsconfig.json files are around.
    tsconfigRaw: { compilerOptions: { target: "ES2022", strict: true } },
    metafile: true,
    logLevel: "warning",
    ...options,
  });
  const files = Object.keys(metafile.inputs);
  const stray = files.filter((file) => FORBIDDEN.some((pattern) => pattern.test(file)));
  if (stray.length > 0) throw new Error(`These parts of the API may not be in a tool: ${stray.join(", ")}`);
  const packages = Object.values(metafile.outputs)
    .flatMap(({ imports }) => imports)
    .filter(({ external, path }) => external && !isBuiltin(path))
    .map(({ path }) => packageOf(path));
  return { files, packages };
}

/** Bundles one tool into `outdir` and returns what went into it. */
export async function buildTool(name, outdir = join(APIFY_ROOT, "dist", name)) {
  await rm(outdir, { recursive: true, force: true });
  await mkdir(outdir, { recursive: true });
  const main = await bundle({
    stdin: {
      contents: `import tool from "./tools/${name}/tool.ts";\nimport { runOnApify } from "./core/platform.ts";\nawait runOnApify(tool);\n`,
      resolveDir: APIFY_ROOT,
      sourcefile: `${name}.ts`,
      loader: "ts",
    },
    outfile: join(outdir, "main.js"),
  });
  const entryPoints = Object.assign({}, ...main.files.map((file) => WORKERS[file]).filter(Boolean));
  const workers = Object.keys(entryPoints).length > 0 ? await bundle({ entryPoints, outdir }) : { files: [], packages: [] };

  const { dependencies } = JSON.parse(readFileSync(join(APIFY_ROOT, "package.json"), "utf8"));
  const used = [...new Set([...main.packages, ...workers.packages])].sort();
  const unnamed = used.filter((dependency) => !dependencies[dependency]);
  if (unnamed.length > 0) throw new Error(`${name} uses packages that package.json does not name: ${unnamed.join(", ")}`);
  await writeFile(join(outdir, "package.json"), `${JSON.stringify({
    name, version: "0.0.0", private: true, type: "module",
    dependencies: Object.fromEntries(used.map((dependency) => [dependency, dependencies[dependency]])),
  }, null, 2)}\n`);
  await cp(join(APIFY_ROOT, "package-lock.json"), join(outdir, "package-lock.json"));
  return { files: [...new Set([...main.files, ...workers.files])].sort(), packages: used };
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const asked = process.argv.slice(2);
  for (const name of asked.length > 0 ? asked : toolNames()) {
    const { files, packages } = await buildTool(name);
    console.log(`${name}: ${files.length} files of this repository, packages ${packages.join(", ")}`);
  }
}
