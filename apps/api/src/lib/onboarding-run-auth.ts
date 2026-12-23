/**
 * The guard for routes a GitHub workflow calls with ONBOARDING_RUN_SECRET:
 * the onboarding run route (routes/internal-onboarding.ts) and the monitors
 * trial (routes/internal-monitors-trial.ts). One definition, so a second route
 * cannot be guarded more loosely than the first.
 *
 * Unset or short secret: 503 and nothing runs. The secret must differ from
 * ADMIN_SECRET, so a leak of one never opens the other's surface.
 */
import { timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../types.js";
import { ADMIN_SECRET_MIN_LENGTH } from "./admin-auth.js";

const ADMIN_SECRET = process.env.ADMIN_SECRET;

/** `secret` overrides the environment in tests. */
export function onboardingRunAuth(secretOf?: () => string | undefined): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const secret = secretOf ? secretOf() : process.env.ONBOARDING_RUN_SECRET;
    if (!secret || secret.length < ADMIN_SECRET_MIN_LENGTH) {
      return c.json(
        {
          error: {
            code: "not_configured",
            message:
              "Set ONBOARDING_RUN_SECRET to at least 32 characters in Railway.",
          },
        },
        503
      );
    }
    if (secret === ADMIN_SECRET) {
      return c.json({ error: { code: "misconfigured", message: "ONBOARDING_RUN_SECRET must differ from ADMIN_SECRET." } }, 503);
    }
    const expected = Buffer.from(`Bearer ${secret}`, "utf-8");
    const provided = Buffer.from(c.req.header("Authorization") ?? "", "utf-8");
    if (
      expected.length !== provided.length ||
      !timingSafeEqual(expected, provided)
    ) {
      return c.json(
        {
          error: {
            code: "unauthorized",
            message:
              "The onboarding secret does not match. Check the GitHub environment secret.",
          },
        },
        401
      );
    }
    return next();
  };
}
