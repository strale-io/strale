/** The API's registry without its database, billing and provider chains. */
import { withAcquisitionMethod } from "../../../apps/api/src/lib/data-access.js";

export interface CapabilityInput {
  [key: string]: unknown;
}

export interface CapabilityResult {
  output: Record<string, unknown>;
  provenance: { source: string; fetched_at: string; [key: string]: unknown };
}

export type CapabilityExecutor = (input: CapabilityInput) => Promise<CapabilityResult>;

const executors = new Map<string, CapabilityExecutor>();

export function registerCapability(slug: string, executor: CapabilityExecutor): void {
  executors.set(slug, executor);
}

/**
 * Run one check. Every one counts as a fetch of a page the person asked for,
 * which is what makes the shared fetch code send its own name, read robots.txt
 * first and stop at a block.
 */
export async function runCapability(slug: string, input: CapabilityInput): Promise<Record<string, unknown>> {
  const executor = executors.get(slug);
  if (!executor) throw new Error(`The check "${slug}" is not part of this tool.`);
  const { output } = await withAcquisitionMethod("customer_directed_fetch", () => executor(input));
  return output;
}
