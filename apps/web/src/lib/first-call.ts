// The first call on /signup: what the page says about its answer. No DOM and no Node imports: this
// module runs in the browser. Tested in test/first-call.test.ts.
import { centsToEur } from "./wallet.ts";

/** Stands for the key in the page as built; the browser script puts the new key there after sign-up. */
export const KEY_PLACEHOLDER = "YOUR_API_KEY";
/** Below every free tool's list price, so a first call is free or refused, never charged. */
export const FIRST_CALL_CAP_CENTS = 1;

export interface DoAnswer {
  error_code?: string;
  details?: { free_calls?: unknown };
  result?: { status?: string; price_cents?: number; wallet_balance_cents?: number; output?: unknown };
}
export interface FirstCallOutcome { ok: boolean; message: string; output?: unknown }

/** `status` is null when no answer came. A failed call is never charged, and the cap keeps a successful one free. */
export function firstCallOutcome(status: number | null, body: DoAnswer | null, support: string): FirstCallOutcome {
  const fail = (message: string) => ({ ok: false, message });
  if (status === null) return fail("No answer came back. Nothing was charged. Check your connection and run it again, or copy the call below.");
  const result = body?.result;
  if (status === 200 && result?.status === "completed" && result.output !== undefined) {
    const balance = typeof result.wallet_balance_cents === "number" ? ` Your balance is ${centsToEur(result.wallet_balance_cents)}.` : "";
    const cost = result.price_cents === 0 ? " The call was free." : typeof result.price_cents === "number" ? ` The call cost ${centsToEur(result.price_cents)}.` : "";
    return { ok: true, message: `It worked.${cost}${balance}`, output: result.output };
  }
  if (status === 401) return fail(`Strale did not accept the key. Nothing was charged. Email ${support} and we will sort it out.`);
  // The API adds free_calls to this refusal only for a free tool. Without it, the tool now has a price.
  const overCap = body?.error_code === "budget_exceeded";
  if (overCap && body.details?.free_calls) return fail("Your free calls for this month are used up. Nothing was charged.");
  if (status === 429) return fail("Too many calls at once. Nothing was charged. Wait a few seconds, then run it again.");
  if (overCap || status === 404 || body?.error_code === "capability_unavailable") return fail("This tool is not available right now. Nothing was charged. Try one of the tools below.");
  return fail(`The call did not work this time. Nothing was charged. Run it again, or email ${support} if it keeps failing.`);
}
