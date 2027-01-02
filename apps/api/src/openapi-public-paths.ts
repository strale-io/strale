/** Previously undocumented REST operations. Response bodies remain open here;
 * the handlers own their schemas. Exact paths are checked against Hono. */
const endpoints: Array<[string, string, string]> = [
  ["get", "/v1/capabilities/health", "Read capability health summary"],
  ["get", "/v1/transactions/{id}/verify", "Verify a transaction integrity chain"],
  ["post", "/v1/signup", "Create an agent account with an email address"],
  ["get", "/v1/demand-signals/categories", "Read demand signal categories"],
  ["post", "/v1/solutions/{slug}/execute", "Execute a solution"],
  ["get", "/v1/web3-assurance/methodology", "Read Web3 assurance methodology"],
  ["get", "/v1/web3-assurance/source-quality", "Read Web3 source quality"],
  ["get", "/v1/web3-assurance/bridge-config-index", "Read the bridge configuration index"],
  ["get", "/v1/web3-assurance/trust-index", "Read the Web3 trust index (temporarily unavailable: answers 503)"],
  ["get", "/v1/platform/facts", "Read current platform facts"],
  ["get", "/v1/public/ops/tests/capabilities/{slug}", "Read tests capabilities for a slug"],
  ["get", "/v1/public/ops/tests/capabilities/{slug}/history", "Read tests capabilities for a slug history"],
  ["get", "/v1/public/ops/tests/capabilities/{slug}/runs", "Read tests capabilities for a slug runs"],
  ["get", "/v1/public/ops/tests/solutions/{slug}", "Read tests solutions for a slug"],
  ["get", "/v1/public/ops/tests/solutions/{slug}/runs", "Read tests solutions for a slug runs"],
  ["get", "/v1/public/ops/tests/capabilities/{slug}/example-output", "Read tests capabilities for a slug example-output"],
  ["get", "/v1/public/ops/tests/dependency-health/summary", "Read tests dependency-health summary"],
  ["get", "/v1/public/ops/tests/dependency-health/history", "Read tests dependency-health history"],
  ["get", "/v1/public/ops/tests/situations", "Read tests situations"],
  ["get", "/v1/public/ops/limitations/capabilities/{slug}", "Read limitations capabilities for a slug"],
  ["get", "/v1/public/ops/limitations/solutions/{slug}", "Read limitations solutions for a slug"],
  ["get", "/v1/public/ops/limitations/batch", "Read limitations capabilities batch"],
  ["get", "/v1/public/ops/limitations/batch/solutions", "Read limitations solutions batch"],
  ["get", "/v1/public/ops/onboarding/readiness", "Read onboarding readiness"],
  ["get", "/v1/public/ops/trust/capabilities/batch", "Read trust capabilities batch"],
  ["get", "/v1/public/ops/trust/solutions/batch", "Read trust solutions batch"],
  ["get", "/v1/audit/{transactionId}", "Read a transaction audit record"],
 ];
export const additionalPublicPaths: Record<string, Record<string, unknown>> = {};
for (const [method, path, summary] of endpoints) {
  (additionalPublicPaths[path] ??= {})[method] = {
    summary,
    parameters: [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: "path", required: true, schema: { type: "string" } })),
    responses: { default: { description: "Endpoint response; errors use the standard error envelope." } },
  };
}
// Required inputs and auth for the newly documented operations.
const execute = additionalPublicPaths["/v1/solutions/{slug}/execute"].post as Record<string, unknown>;
execute.security = [{ BearerAuth: [] }];
execute.requestBody = { required: true, content: { "application/json": { schema: {
  type: "object", required: ["inputs"], properties: {
    inputs: { type: "object", additionalProperties: true },
    max_price_cents: { type: "integer", minimum: 1 },
    dry_run: { type: "boolean", default: false, description: "If true, answers with the price and whether the wallet covers it. Nothing runs, nothing is charged, and an `Idempotency-Key` can still be used for the real call." },
  },
} } } };
execute.description =
  "`dry_run: true` returns a quote, the same as POST /v1/do gives for this bundle. These are refused with HTTP 400 before anything runs, uncharged: a `dry_run` that is not true or false; `require_fresh: true`, `max_latency_ms` and `max_total_price_cents`, which a bundle does not support; and any of these options inside `inputs`.";
execute.responses = {
  "200": { description: "With `dry_run: true`, `{dry_run, would_execute, price_cents, wallet_balance_cents, available_cents, held_cents, wallet_sufficient}`. Otherwise the steps' results. `result.provenance.attributions` lists the notices the steps' sources ask for (`tool`, `attribution`, and the licence where the source names one); it is absent when no step has one. Keep them with the data if you pass it on. A bundle paid over x402 returns the same list in `_meta.provenance`, and GET /v1/transactions/{id} returns it in `provenance`." },
  default: { description: "Endpoint response; errors use the standard error envelope." },
};
for (const path of ["/v1/public/ops/trust/capabilities/batch", "/v1/public/ops/trust/solutions/batch", "/v1/public/ops/limitations/batch", "/v1/public/ops/limitations/batch/solutions"]) {
  const operation = additionalPublicPaths[path].get as { parameters: unknown[] };
  operation.parameters.push({ name: "slugs", in: "query", required: true, description: "Comma-separated slugs (maximum 100).", schema: { type: "string" } });
}
// GET /v1/capabilities/health runs authMiddleware (routes/capabilities.ts).
(additionalPublicPaths["/v1/capabilities/health"].get as Record<string, unknown>).security = [{ BearerAuth: [] }];
// The handler answers 400 invalid_request without ?dependency= (routes/internal-tests.ts).
(additionalPublicPaths["/v1/public/ops/tests/dependency-health/history"].get as { parameters: unknown[] }).parameters.push(
  { name: "dependency", in: "query", required: true, description: "Dependency name, e.g. vies.", schema: { type: "string" } },
  { name: "days", in: "query", required: false, description: "Window in days (1 to 90, default 7).", schema: { type: "integer", minimum: 1, maximum: 90, default: 7 } },
);
const signup = additionalPublicPaths["/v1/signup"].post as Record<string, unknown>;
signup.requestBody = { required: true, content: { "application/json": { schema: {
  type: "object", required: ["email"], properties: { email: { type: "string", format: "email" }, name: { type: "string" } },
} } } };
signup.responses = { "201": { description: "Agent account created. Returns `api_key` (shown once), `balance_cents` and `first_call`: a call to a free tool with the new key filled in, as `method`, `url`, `headers` and `body`, and as `curl`. `first_call` may be absent." }, default: { description: "Standard error response" } };
