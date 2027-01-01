/** A run without Apify: what a tool writes and what it would be paid for. */
import { runTool, type Platform, type Summary } from "../core/run.js";
import type { Row, Tool } from "../core/tool.js";

export interface Run { rows: Row[]; paid: Row[]; writes: number; summary: Summary }
export interface Limits { affordable?: number; endsAt?: number; finished?: string[]; writeFails?: boolean }

export async function run(tool: Tool<any>, input: Row, limits: Limits = {}): Promise<Run> {
  const rows: Row[] = [];
  const paid: Row[] = [];
  let writes = 0;
  const platform: Platform = {
    input: async () => input,
    finished: async () => new Set(limits.finished ?? []),
    write: async (written, isPaid) => {
      if (limits.writeFails) throw new Error("storage is down");
      // What reaches the dataset is JSON.
      const stored = JSON.parse(JSON.stringify(written)) as Row[];
      writes++;
      rows.push(...stored);
      if (isPaid) paid.push(...stored);
    },
    affordable: () => (limits.affordable ?? Infinity) - paid.length,
    endsAt: () => limits.endsAt ?? null,
    status: async () => undefined,
  };
  const summary = await runTool(tool, platform);
  return { rows, paid, writes, summary };
}

export const byAddress = (rows: Row[]): Record<string, Row> => Object.fromEntries(rows.map((row) => [row.input_url, row]));
