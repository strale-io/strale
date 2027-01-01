/** The Apify side of a run. */
import { Actor, log } from "apify";
import { runTool, type Platform } from "./run.js";
import { InputError, PAID_EVENT, ROW_EVENT, type Row, type Tool } from "./tool.js";

const PAGE = 1_000;

/**
 * Stops a run whose prices are set up in a way this tool was not made for:
 * charging for every row would charge failed addresses, and without our own
 * event nothing is charged at all.
 */
export function pricingProblem(pricing: { isPayPerEvent: boolean; perEventPrices: Record<string, number> }): string | null {
  if (!pricing.isPayPerEvent) return null;
  if ((pricing.perEventPrices[ROW_EVENT] ?? 0) > 0) {
    return `Nothing was checked: this Actor's pricing charges for every row (${ROW_EVENT}), which would charge failed addresses too. The publisher must remove that event.`;
  }
  if (pricing.perEventPrices[PAID_EVENT] === undefined) {
    return `Nothing was checked: this Actor's pricing has no "${PAID_EVENT}" event. The publisher must add it.`;
  }
  return null;
}

const apify: Platform = {
  input: async () => (await Actor.getInput<Row>()) ?? {},
  async finished() {
    const dataset = await Actor.openDataset<Row>();
    const done = new Set<string>();
    for (let offset = 0; ; offset += PAGE) {
      const { items } = await dataset.getData({ offset, limit: PAGE, fields: ["input_url", "error_code"] });
      for (const row of items) {
        if (typeof row.input_url === "string" && row.error_code !== "not_started") done.add(row.input_url);
      }
      if (items.length < PAGE) return done;
    }
  },
  async write(rows, paid) {
    if (paid) await Actor.pushData(rows, PAID_EVENT);
    else await Actor.pushData(rows);
  },
  affordable: () => Actor.getChargingManager().calculateMaxEventChargeCountWithinLimit(PAID_EVENT),
  endsAt: () => {
    const end = Actor.configuration.timeoutAt;
    return end ? new Date(end).getTime() : null;
  },
  async status(message) {
    await Actor.setStatusMessage(message);
  },
};

export async function runOnApify<Options>(tool: Tool<Options>): Promise<void> {
  await Actor.init();
  const problem = Actor.isAtHome() ? pricingProblem(Actor.getChargingManager().getPricingInfo()) : null;
  if (problem) {
    await Actor.fail(problem);
    return;
  }
  let message: string;
  let failed = true;
  try {
    message = (await runTool(tool, apify)).message;
    failed = false;
  } catch (err) {
    if (err instanceof InputError) {
      message = `The input cannot be used. ${err.message}`;
    } else {
      log.exception(err as Error, "The run stopped");
      message = "The run stopped because of a problem in this tool. Addresses without a result were not charged.";
    }
  }
  await tool.close?.().catch(() => undefined);
  await (failed ? Actor.fail(message) : Actor.exit(message));
}
