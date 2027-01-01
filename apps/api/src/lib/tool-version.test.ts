import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { WAITING_WHEN_DECIDED } from "./same-day-launch.js";
import { toolVersion } from "./tool-version.js";

const root = mkdtempSync(join(tmpdir(), "tool-version-"));
const put = (file: string, text: string) =>
  writeFileSync(join(root, file.startsWith("manifests/") ? "" : "apps/api/src", file), text);
afterAll(() => rmSync(root, { recursive: true, force: true }));

beforeEach(() => {
  mkdirSync(join(root, "apps/api/src/capabilities/lib"), { recursive: true });
  mkdirSync(join(root, "apps/api/src/families/f/tools"), { recursive: true });
  mkdirSync(join(root, "manifests"), { recursive: true });
  put("families/f/engine.ts", "// engine");
  put("families/f/tools/c.yaml", "slug: c");
  put("families/f/tools/d.yaml", "slug: d");
  put("manifests/c.yaml", "slug: c");
  put("capabilities/a.ts", `import { h } from "./lib/helper.js";\nimport { registerCapability } from "./index.js";\n`);
  put("capabilities/lib/helper.ts", "export const h = 1;");
  put("capabilities/index.ts", "// shared");
  put("manifests/a.yaml", "slug: a");
});

describe("toolVersion", () => {
  it.each<[string, () => void, number, boolean]>([
    ["nothing changed", () => {}, 5, true],
    ["its code changed", () => put("capabilities/a.ts", "// new"), 5, false],
    ["a helper it imports changed", () => put("capabilities/lib/helper.ts", "export const h = 2;"), 5, false],
    ["its manifest changed", () => put("manifests/a.yaml", "slug: a\nx: 1"), 5, false],
    ["its price changed", () => {}, 6, false],
    ["the code every tool loads changed", () => put("capabilities/index.ts", "// new"), 5, true],
  ])("when %s", (_what, change, price, same) => {
    const before = toolVersion("a", 5, root);
    change();
    expect(toolVersion("a", price, root) === before).toBe(same);
  });
  it("follows a shared engine and the tool's own settings, not its sibling's", () => {
    const before = toolVersion("c", 5, root);
    expect(before).not.toBeNull();
    put("families/f/tools/d.yaml", "slug: d\nx: 1");
    expect(toolVersion("c", 5, root)).toBe(before);
    put("families/f/tools/c.yaml", "slug: c\nx: 1");
    const settings = toolVersion("c", 5, root);
    expect(settings).not.toBe(before);
    put("families/f/engine.ts", "// new engine");
    expect(toolVersion("c", 5, root)).not.toBe(settings);
  });
  it("is unknown without the code or the manifest", () => expect(toolVersion("b", 5, root)).toBeNull());
  it("finds every tool that is waiting", () => {
    expect(WAITING_WHEN_DECIDED.filter((slug) => toolVersion(slug, 5) === null)).toEqual([]);
  });
});
