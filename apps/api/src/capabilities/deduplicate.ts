import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { readStringArray } from "../lib/capability-input.js";
import { editDistance } from "../lib/edit-distance.js";
import { withTimeLimit } from "../lib/time-limit.js";

const COMPARE_LIMIT_MS = 3_000;

registerCapability("deduplicate", async (input: CapabilityInput) => {
  const data = input.data ?? input.items;
  if (!data) throw inputRefusal("'data' is required. Provide a JSON array of objects.", "data", "Send 'data' as a JSON array of objects.");

  let rows: Record<string, unknown>[];
  if (typeof data === "string") {
    rows = JSON.parse(data);
  } else if (Array.isArray(data)) {
    rows = data as Record<string, unknown>[];
  } else {
    throw inputRefusal("'data' must be a JSON array of objects.", "data", "Send 'data' as a JSON array of objects.");
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      output: { deduplicated: [], duplicates_found: [], original_count: 0, deduplicated_count: 0 },
      provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
    };
  }

  const requestedMatchFields = readStringArray(input.match_fields, "match_fields");
  const matchFields =
    requestedMatchFields.length > 0 ? requestedMatchFields : Object.keys(rows[0] ?? {});
  const threshold = Number(input.threshold ?? 0.8);

  // Every row is compared with every other, so the work grows with the square of the input.
  const { deduplicated, duplicatesFound } = withTimeLimit(
    () => findDuplicates(rows, matchFields, threshold),
    () => inputRefusal("'data' must be small enough to compare every row with every other in one call.", "data", "Send 'data' in smaller batches, or set 'match_fields' to a few short fields."),
    COMPARE_LIMIT_MS,
  );

  return {
    output: {
      deduplicated,
      duplicates_found: duplicatesFound,
      original_count: rows.length,
      deduplicated_count: deduplicated.length,
      removed_count: rows.length - deduplicated.length,
      match_fields: matchFields,
      threshold,
    },
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
});

/** One cell, prepared once instead of again for every pair it is compared in. */
interface Cell { raw: string; text: string; words: string }

function readCell(value: unknown): Cell {
  const raw = String(value ?? "");
  const text = raw.toLowerCase().trim();
  return { raw, text, words: text.split(/\s+/).sort().join(" ") };
}

function findDuplicates(rows: Record<string, unknown>[], matchFields: string[], threshold: number) {
  const deduplicated: Record<string, unknown>[] = [];
  const duplicatesFound: Array<{ original_index: number; duplicate_index: number; score: number; fields: Record<string, unknown> }> = [];
  const isUsed = new Set<number>();
  const cells = rows.map((row) => matchFields.map((field) => readCell(row[field])));

  for (let i = 0; i < rows.length; i++) {
    if (isUsed.has(i)) continue;

    deduplicated.push(rows[i]);

    for (let j = i + 1; j < rows.length; j++) {
      if (isUsed.has(j)) continue;

      const scores = cells[i].map((cell, f) => cellSimilarity(cell, cells[j][f]));
      const score = scores.length === 0 ? 0 : scores.reduce((sum, s) => sum + s, 0) / scores.length;
      if (score >= threshold) {
        isUsed.add(j);
        duplicatesFound.push({
          original_index: i,
          duplicate_index: j,
          score: Math.round(score * 1000) / 1000,
          fields: Object.fromEntries(matchFields.map((field, f) => [field, { original: rows[i][field], duplicate: rows[j][field], score: scores[f] }])),
        });
      }
    }
  }
  return { deduplicated, duplicatesFound };
}

function cellSimilarity(a: Cell, b: Cell): number {
  if (a.raw === b.raw) return 1;
  if (a.text === b.text) return 0.99;
  if (!a.text || !b.text) return 0;
  if (a.words === b.words) return 0.95;
  return 1 - editDistance(a.text, b.text) / Math.max(a.text.length, b.text.length);
}
