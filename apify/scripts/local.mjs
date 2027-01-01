/**
 * Builds a tool and runs it on this machine, without Apify:
 *   npm run local -- <tool> https://example.com https://example.com/missing
 *   npm run local -- <tool> '{"urls": ["https://example.com"], "check_links": false}'
 * Prints the rows. The run's files stay in storage/<tool>/ until the next one.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildTool, toolNames } from "./build.mjs";
import { APIFY_ROOT } from "./swaps.mjs";

const [name, ...rest] = process.argv.slice(2);
if (!toolNames().includes(name) || rest.length === 0) {
  console.error(`Give a tool (${toolNames().join(", ")}) and at least one address.`);
  process.exit(1);
}
const input = rest[0].startsWith("{") ? rest[0] : JSON.stringify({ urls: rest });

const storage = join(APIFY_ROOT, "storage", name);
rmSync(storage, { recursive: true, force: true });
mkdirSync(join(storage, "key_value_stores/default"), { recursive: true });
writeFileSync(join(storage, "key_value_stores/default/INPUT.json"), input);

await buildTool(name);
// Only what the tool needs: no key that happens to be set here reaches it.
const { PATH, HOME, CHROME_PATH } = process.env;
const { status } = spawnSync(process.execPath, [join(APIFY_ROOT, "dist", name, "main.js")], {
  stdio: "inherit",
  env: { PATH, HOME, ...(CHROME_PATH && { CHROME_PATH }), CRAWLEE_STORAGE_DIR: storage, CRAWLEE_PURGE_ON_START: "0" },
});

const rows = join(storage, "datasets/default");
for (const file of existsSync(rows) ? readdirSync(rows).filter((file) => /^\d+\.json$/.test(file)).sort() : []) {
  console.log(readFileSync(join(rows, file), "utf8"));
}
process.exitCode = status ?? 1;
