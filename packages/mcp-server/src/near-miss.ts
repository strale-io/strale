/**
 * Refuses a misspelt dry run or price limit.
 *
 * The MCP SDK drops every argument a tool does not declare before the tool
 * sees it. For most that is harmless. Dropping `dryRun: true` or
 * `maxPriceCents: 1` instead runs and charges a call that its caller asked not
 * to run, or to hold to a lower price. So these names, and only these, are
 * refused with the right one. Other unknown arguments are still dropped.
 */
import { z } from "zod";

/** Compared without case and punctuation: dryRun, dry-run, is_dry_run. */
const DRY_RUN = /^(is)?dryrun$/;
const AMOUNT = "(price|cost|spend(ing)?|charge|budget)";
const UNIT = "(in)?(eur|euros?|usd|dollars?)?(cents?)?";
/** maxPriceCents, max_price_usd, max_price_per_call, price_limit, budget_cents, max_cents. */
const PRICE_LIMIT = new RegExp(
  `^((max(imum)?(total)?${AMOUNT}|${AMOUNT}(max|limit|cap))(per(call|request))?${UNIT}(per(call|request))?` +
    "|(max(imum)?|budget)(in)?(eur|euros?|usd|dollars?|cents?|(eur|euro|usd|dollar)cents?))$",
);

const NOTHING = "Nothing ran and nothing was charged.";

function refusal(name: string, value: unknown, shape: z.ZodRawShape, limitName: string | undefined): string | null {
  // A tool's own input is never a misspelling, whatever it is called.
  if (Object.hasOwn(shape, name) || value === undefined || value === null) return null;
  const plain = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const shown = name.slice(0, 40);
  if (DRY_RUN.test(plain)) {
    if (value === false) return null;
    return Object.hasOwn(shape, "dry_run")
      ? `'${shown}' is not an argument here. Use dry_run. ${NOTHING}`
      : `This tool has no dry run, so '${shown}' is refused. Its description gives the price. ${NOTHING}`;
  }
  if (limitName && PRICE_LIMIT.test(plain)) {
    const own = Object.hasOwn(shape, "inputs") ? " An input of the tool you run goes inside inputs." : "";
    return `'${shown}' is not an argument here. Use ${limitName}, in EUR cents.${own} ${NOTHING}`;
  }
  return null;
}

class RefusingObject<T extends z.ZodRawShape> extends z.ZodObject<T> {
  limitName?: string;

  override _parse(input: z.ParseInput): z.ParseReturnType<this["_output"]> {
    const args: unknown = input.data;
    if (typeof args === "object" && args !== null && !Array.isArray(args)) {
      const refusals = Object.entries(args)
        .map(([name, value]) => refusal(name, value, this.shape, this.limitName))
        .filter((message) => message !== null);
      if (refusals.length > 0) {
        const ctx = this._getOrReturnCtx(input);
        for (const message of refusals) z.addIssueToContext(ctx, { code: z.ZodIssueCode.custom, message });
        return z.INVALID;
      }
    }
    // A null dry_run counts as left out, as in the API. The listed type stays boolean.
    if (typeof args === "object" && args !== null && "dry_run" in args && args.dry_run === null) {
      return super._parse({ data: { ...args, dry_run: undefined }, path: input.path, parent: input.parent });
    }
    return super._parse(input);
  }
}

/**
 * The same schema, listed to clients exactly as before, that refuses a
 * misspelt dry run or price limit. `limitName`: the tool's argument for the
 * most a call may cost; left out for a tool that can never charge.
 */
export function refuseNearMisses<T extends z.ZodRawShape>(schema: z.ZodObject<T>, limitName?: string): z.ZodObject<T> {
  const refusing = new RefusingObject<T>(schema._def);
  refusing.limitName = limitName;
  return refusing;
}
