/**
 * One CORS policy for the x402 rail.
 *
 * Payment IS the auth on /x402/*, so any origin may call it. Two places used
 * to configure CORS for these paths with different settings: app.ts answered
 * every OPTIONS preflight first, with GET-only methods and Content-Type as the
 * only allowed header, so the more permissive policy in the route file was
 * never reached for a preflight. A browser agent sending PAYMENT-SIGNATURE or
 * X-PAYMENT was refused before it could pay. Both places now use this one.
 */

import { cors } from "hono/cors";

/** Request headers a paying client sends (v2, v1 and the bare form). */
export const X402_ALLOW_HEADERS = [
  "Content-Type",
  "PAYMENT-SIGNATURE",
  "X-PAYMENT",
  "Payment",
  "X-PAYMENT-RESPONSE",
];

/** Response headers a browser client must be able to read. */
export const X402_EXPOSE_HEADERS = ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE", "X-PAYMENT-RESPONSE"];

export function x402Cors() {
  return cors({
    origin: "*",
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: X402_ALLOW_HEADERS,
    exposeHeaders: X402_EXPOSE_HEADERS,
  });
}
