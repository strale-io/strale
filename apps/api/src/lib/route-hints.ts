/**
 * The next step for a request that matched no route.
 *
 * Agents guess addresses (/v1/tools, /v1/execute). A bare 404 leaves them
 * there, so it names the documentation and the tool list, and for a common
 * guess the route that does the job. The table is static: the 404 path does no
 * database work. route-hints.test.ts checks that every address named here is
 * registered on the app.
 */
export const DOCS_URL = "https://strale.io/docs";
export const TOOL_LIST = "GET /v1/capabilities";

export interface RouteHint {
  /** Guessed paths, lower case, no trailing slash. */
  guesses: readonly string[];
  /** The route to use, as "METHOD /path". */
  use: string;
  /**
   * The route for one named item, when something follows the guessed path.
   * Without it only the guess itself matches: below /v1/do or /v1/wallet there
   * are real routes of their own.
   */
  useItem?: string;
}

export const ROUTE_HINTS: readonly RouteHint[] = [
  {
    guesses: ["/v1/tools", "/v1/capability", "/v1/catalog", "/tools", "/capabilities", "/catalog"],
    use: TOOL_LIST,
    useItem: "GET /v1/capabilities/{slug}",
  },
  { guesses: ["/v1/do", "/v1/execute", "/v1/run", "/do", "/execute", "/run"], use: "POST /v1/do" },
  { guesses: ["/v1/search", "/v1/suggest", "/search", "/suggest"], use: "POST /v1/suggest" },
  { guesses: ["/v1/solution", "/v1/bundles", "/solutions"], use: "GET /v1/solutions", useItem: "GET /v1/solutions/{slug}" },
  // Real routes, asked for with the wrong method or spelling.
  { guesses: ["/v1/do/batch"], use: "POST /v1/do/batch" },
  { guesses: ["/v1/suggest/typeahead"], use: "GET /v1/suggest/typeahead" },
  { guesses: ["/v1/wallet/topup", "/v1/wallet/top-up"], use: "POST /v1/wallet/topup" },
  { guesses: ["/v1/mcp"], use: "POST /mcp" },
  { guesses: ["/v1/register", "/register", "/v1/auth/register"], use: "POST /v1/auth/register" },
  { guesses: ["/v1/balance", "/v1/wallet"], use: "GET /v1/wallet/balance" },
  { guesses: ["/x402", "/v1/x402"], use: "GET /x402/catalog" },
  { guesses: ["/v1/openapi.json", "/openapi", "/swagger.json"], use: "GET /openapi.json" },
  { guesses: ["/v1/health"], use: "GET /health" },
];

/** A caller's text as it may be repeated back: printable and bounded. */
export function shownInput(value: string, max = 200): string {
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "?");
  return clean.length > max ? `${clean.slice(0, max)}...` : clean;
}

function hintFor(path: string): string | undefined {
  const p = path.toLowerCase().replace(/\/+$/, "");
  for (const h of ROUTE_HINTS) {
    for (const guess of h.guesses) {
      if (p === guess) return h.use;
      if (h.useItem && p.startsWith(`${guess}/`)) return h.useItem;
    }
  }
  return undefined;
}

export function noRouteDetails(path: string): Record<string, unknown> {
  const use = hintFor(path);
  return {
    fix: use
      ? `Use ${use}. The documentation is at ${DOCS_URL}.`
      : `See ${DOCS_URL}, or list the tools with ${TOOL_LIST}.`,
    ...(use ? { try: use } : {}),
    docs_url: DOCS_URL,
    tool_list: TOOL_LIST,
  };
}

/**
 * The whole 404 body. app.notFound and every route that hides by looking like
 * an unknown one use it, so the two cannot drift apart.
 */
export function noRouteBody(method: string, path: string) {
  return {
    error_code: "not_found" as const,
    message: `No route matches ${shownInput(method, 20)} ${shownInput(path)}`,
    details: noRouteDetails(path),
  };
}
