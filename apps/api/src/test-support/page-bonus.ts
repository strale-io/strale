/**
 * The /topup page's own bonus function (apps/web/src/lib/wallet.ts), so a test
 * can compare what the page shows with what the API credits. Compiled here
 * rather than imported: a plain import makes Vite load apps/web's tsconfig,
 * which extends a package the API's CI jobs do not install.
 */
import { readFileSync } from "node:fs";
import ts from "typescript";
import type { BonusTier } from "../lib/topup-bonus.js";

export async function loadPageBonus(): Promise<(cents: number, tiers: readonly BonusTier[]) => number> {
  const source = readFileSync(new URL("../../../web/src/lib/wallet.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const page = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
  if (typeof page.bonusFor !== "function") throw new Error("apps/web/src/lib/wallet.ts no longer exports bonusFor");
  return page.bonusFor;
}
