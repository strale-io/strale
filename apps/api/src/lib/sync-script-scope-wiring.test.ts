/**
 * The script must gate its DIFF on the same selection it passes to the WRITE.
 *
 * ## Why this is a source check
 *
 * `scripts/sync-manifest-canonical-to-db.ts` executes top-level against a live
 * database and sits outside the tsconfig graph, so a test cannot import it.
 * That is the same constraint `sync-script-field-parity.test.ts` documents and
 * the same remedy it settled on.
 *
 * Everything that CAN be proven by execution has been moved into
 * `manifest-sync-fields.ts` and is unit- and integration-tested there. What is
 * irreducibly left in the script is the wiring: that one `selection` object
 * feeds both the `compare()` gate and `buildAssignments()`. If those two ever
 * took different sets, the printed diff would stop describing the write — and
 * the diff is the artefact a founder approves a scoped mutation against, so a
 * diff wider than the write is worse than no diff at all.
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SCRIPT = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    "../../scripts/sync-manifest-canonical-to-db.ts",
  ),
  "utf-8",
);

/** Does this source gate compare() on a set derived from `selection.fields`? */
function gatesDiffOnSelection(src: string): boolean {
  return (
    /const\s+selected\s*=\s*new\s+Set\(\s*selection\.fields\s*\)/.test(src) &&
    /function\s+compare\([\s\S]{0,200}?if\s*\(!selected\.has\(field\)\)\s*return;/.test(src)
  );
}

/** Does it derive the write from the same `selection.fields`? */
function writesFromSelection(src: string): boolean {
  // `drifts` is itself computed only for selected fields (compare() is gated),
  // so this is the selection narrowed to what actually differs.
  return /buildAssignments\(\s*drifts\s*,/.test(src);
}

describe("the script wires one selection into both the diff and the write", () => {
  it("gates compare() on the selection", () => {
    expect(
      gatesDiffOnSelection(SCRIPT),
      "compare() no longer skips unselected fields — the printed diff can now " +
        "be wider than the UPDATE, which is the artefact a scoped grant is " +
        "approved against.",
    ).toBe(true);
  });

  it("derives the write from the drifted subset of the same selection", () => {
    expect(writesFromSelection(SCRIPT)).toBe(true);
  });

  it("never reaches a credential before the scope is parsed", () => {
    // An invalid scope should cost nothing and touch no credential.
    //
    // This used to compare the parse against openOperatorWriteDb only, and so
    // did not notice that `config({ path: … })` — which loads the root .env,
    // write credential included, into process.env — ran BEFORE it.
    // Reviewer-found; dotenv is now part of the ordering.
    const parseAt = SCRIPT.indexOf("parseFieldSelection(args)");
    // Matched on the CALL, not the phrase: the comment above this ordering
    // mentions `config({ path: … })` and an indexOf on that prefix found the
    // comment first, which is its own small lesson about source scans.
    const dotenvAt = SCRIPT.search(/config\(\{ path: resolve\(/);
    const connectAt = SCRIPT.indexOf("openOperatorWriteDb(");
    expect(parseAt).toBeGreaterThan(-1);
    expect(dotenvAt).toBeGreaterThan(-1);
    expect(connectAt).toBeGreaterThan(-1);
    expect(parseAt, "dotenv loads the environment before the scope is validated").toBeLessThan(
      dotenvAt,
    );
    expect(parseAt, "the write connection opens before the scope is validated").toBeLessThan(
      connectAt,
    );
  });

  it("prints the selected set, so the authorised scope is reconstructable", () => {
    expect(SCRIPT).toMatch(/Field scope:/);
    expect(SCRIPT).toMatch(/Audit: slug=/);
  });
});
