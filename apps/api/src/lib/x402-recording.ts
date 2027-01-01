import { getDb } from "../db/index.js";
import { x402OrphanSettlements } from "../db/schema.js";
import { logError } from "./log.js";
import { inputForPersistence } from "./never-persist-inputs.js";
import { outputForPersistence } from "./not-kept-outputs.js";
import { sliceStorable, toStorableJson } from "./storable-json.js";

/** Preserve a paid result when its terminal record cannot be written. The caller has looked first whether it was (lib/do/late-call.ts confirmedEnd). */
export async function captureX402RecordingFailure<T extends {
  settlementId?: string;
  capabilityId: string | null;
  solutionSlug: string | null;
  slug: string;
  payerAddress?: string | null;
  priceUsd: number;
  priceCents: number;
  inputs: Record<string, unknown>;
  output?: unknown;
}>(db: ReturnType<typeof getDb>, args: T, err: unknown): Promise<void> {
  logError("x402-transaction-recording-failed", err);
  // CCO P0 #12: settlement preceded this INSERT and is irreversible.
  // Capture the orphan in a dedicated table so operations can reconcile
  // (recreate the transactions row OR refund the customer at payer_address).
  // Best-effort; if the orphan write also fails, we log and the only
  // remaining recovery is on-chain reconciliation against our wallet.
  if (args.settlementId) {
    try {
      await db.insert(x402OrphanSettlements).values({
        settlementId: args.settlementId,
        capabilitySlug: args.capabilityId ? args.slug : null,
        solutionSlug: args.solutionSlug,
        payerAddress: args.payerAddress ?? null,
        priceUsd: args.priceUsd.toFixed(4),
        priceCents: args.priceCents,
        // `args` carries the caller's inputs; a never-persisted field
        // (lib/never-persist-inputs.ts) and an answer that is not kept
        // (lib/not-kept-outputs.ts) are masked here like everywhere else.
        // Nothing in them may stop this write: it is the last one there is.
        rawArgs: toStorableJson(
          { ...args, inputs: inputForPersistence(args.slug, args.inputs), output: outputForPersistence(args.slug, args.output) }, "[nested too deep to be recorded]",
        ).value as unknown as Record<string, unknown>,
        failureReason: sliceStorable(toStorableJson(err instanceof Error ? err.message : String(err)).value, 500),
      });
      logError("x402-orphan-settlement-recorded", new Error(
        `Settlement ${args.settlementId} captured in x402_orphan_settlements for manual reconciliation`,
      ), { settlementId: args.settlementId });
    } catch (orphanErr) {
      // Both writes failed. This is a rare double-failure that
      // requires on-chain reconciliation. Log loudly with all the
      // context we have so an operator can manually recover.
      logError("x402-orphan-settlement-write-also-failed", orphanErr, {
        settlementId: args.settlementId,
        payerAddress: args.payerAddress,
        priceUsd: args.priceUsd,
        slug: args.slug,
        capabilityId: args.capabilityId,
        solutionSlug: args.solutionSlug,
      });
    }
  }
}
