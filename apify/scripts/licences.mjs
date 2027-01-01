/**
 * Which licence every installed npm package has: `npm run licences`. Fails on
 * one that is not on the list below. LICENCES.md says why the listed ones
 * allow commercial use, and covers what is not an npm package.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { APIFY_ROOT } from "./swaps.mjs";

/** Licences that allow use in a paid, closed tool without passing on its source. */
export const ALLOWED = new Set([
  "MIT", "MIT-0", "ISC", "0BSD", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "BlueOak-1.0.0", "CC0-1.0",
  // File by file: only a changed file of the package itself would have to be shared. None is changed.
  "MPL-2.0",
]);

/** Whether an SPDX expression can be met with the licences above. */
export function allowed(expression) {
  return expression.replace(/[()]/g, "").split(" OR ").some((option) => option.split(" AND ").every((name) => ALLOWED.has(name.trim())));
}

/** Every package an Actor can hold, by name and version; the ones only used to build are left out. */
export function packages() {
  const lock = JSON.parse(readFileSync(join(APIFY_ROOT, "package-lock.json"), "utf8"));
  return Object.entries(lock.packages)
    .filter(([path, { dev }]) => path !== "" && !dev)
    .map(([path, { version, license }]) => ({ name: path.split("node_modules/").at(-1), version, license: license ?? licenceInPackage(path) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A few old packages have their licence only in their own package.json, in an older form. */
function licenceInPackage(path) {
  try {
    const { license, licenses } = JSON.parse(readFileSync(join(APIFY_ROOT, path, "package.json"), "utf8"));
    return license?.type ?? license ?? licenses?.map(({ type }) => type).join(" OR ") ?? "unknown";
  } catch {
    return "unknown";
  }
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const byLicence = Map.groupBy(packages(), ({ license }) => license);
  for (const [licence, found] of [...byLicence].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`${allowed(licence) ? "ok " : "NO "} ${licence}: ${found.map(({ name, version }) => `${name}@${version}`).join(", ")}`);
  }
  if ([...byLicence.keys()].some((licence) => !allowed(licence))) process.exitCode = 1;
}
