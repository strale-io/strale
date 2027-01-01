import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { WAITING_WHEN_DECIDED } from "./same-day-launch.js";
import { toolVersion } from "./tool-version.js";

const root = mkdtempSync(join(tmpdir(), "tool-version-"));
const roots = { capabilities: join(root, "capabilities"), manifests: join(root, "manifests") };
const put = (file: string, text: string) => writeFileSync(join(root, file), text);
afterAll(() => rmSync(root, { recursive: true, force: true }));

beforeEach(() => {
  mkdirSync(join(roots.capabilities, "lib"), { recursive: true });
  mkdirSync(roots.manifests, { recursive: true });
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
    const before = toolVersion("a", 5, roots);
    change();
    expect(toolVersion("a", price, roots) === before).toBe(same);
  });
  it("is unknown without the code or the manifest", () => expect(toolVersion("b", 5, roots)).toBeNull());
  it("finds every tool that is waiting", () => {
    expect(WAITING_WHEN_DECIDED.filter((slug) => toolVersion(slug, 5) === null)).toEqual([]);
  });
});
