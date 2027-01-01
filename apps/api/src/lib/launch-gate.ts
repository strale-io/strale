/** The route side of a launch switch (lib/launch-switch.ts). */
import type { Context } from "hono";
import { apiError } from "./errors.js";
import { launchAccountIds, launchMode } from "./launch-switch.js";
import { logError } from "./log.js";
import { authMiddleware } from "./middleware.js";
import type { AppEnv, User } from "../types.js";

/** Middleware that answers 404 to everyone the switch is not open to. */
export function launchGate(readSwitch: () => string | undefined, label: string) {
  return async function gate(c: Context<AppEnv>, next: () => Promise<void>) {
    const value = readSwitch();
    const mode = launchMode(value);
    if (mode === "on") return next();
    if (mode === "internal") {
      // Authenticate here only to learn who is asking. Every refusal, a missing
      // or wrong key included, is the 404 below, so nobody else can
      // tell this mode from off. The route's own authMiddleware still runs.
      let authenticated = false;
      try {
        await authMiddleware(c, async () => { authenticated = true; });
      } catch (err) {
        // A failed key lookup too: a 500 here would tell this mode from off.
        logError(`${label}-gate-lookup-failed`, err);
      }
      if (authenticated && launchAccountIds(value).includes((c.get("user") as User).id)) return next();
    }
    return c.json(apiError("not_found", "Not found."), 404);
  };
}
