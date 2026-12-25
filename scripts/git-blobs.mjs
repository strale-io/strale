import { execFileSync } from "node:child_process";

/**
 * Reads many git objects with one process. `specs` are `<commit>:<path>` or
 * `:<path>` (the index). Returns a Map from spec to text, or to null when git
 * has no such file. Throws when git itself cannot run.
 *
 * Starting a process per file is what made the project context check slow: it
 * reads several hundred files, on every commit, push and session stop.
 */
export function readBlobs(root, specs) {
  const contents = new Map();
  if (specs.length === 0) return contents;
  if (specs.some((spec) => spec.includes("\n"))) throw new Error("a git object name cannot contain a newline");
  const out = execFileSync("git", ["cat-file", "--batch"], {
    cwd: root,
    input: `${specs.join("\n")}\n`,
    maxBuffer: 1024 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let at = 0;
  for (const spec of specs) {
    const end = out.indexOf(10, at);
    if (end < 0) throw new Error(`git cat-file stopped before ${spec}`);
    const header = out.toString("utf8", at, end);
    at = end + 1;
    const found = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header);
    if (!found) {
      contents.set(spec, null);
      continue;
    }
    const size = Number(found[2]);
    contents.set(spec, found[1] === "blob" ? out.toString("utf8", at, at + size) : null);
    at += size + 1;
  }
  return contents;
}
