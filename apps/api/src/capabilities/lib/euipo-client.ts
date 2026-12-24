import { logError } from "../../lib/log.js";
import { MAX_FETCHED_API_RESPONSE_BYTES, ResourceLimitError, readJsonWithLimit } from "../../lib/resource-limits.js";
import { UpstreamUnavailableError, httpUnavailable } from "../../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../../lib/user-agent.js";

/**
 * The login and the request for EUIPO's official Trademark search API 1.1.0.
 *
 * Written from EUIPO's published documentation (read 2026-12-24), not from an
 * observed answer: nobody has logged in with this code yet.
 *   https://dev-sandbox.euipo.europa.eu/security
 *   https://dev-sandbox.euipo.europa.eu/faq
 *   https://dev-sandbox.euipo.europa.eu/product/trademark-search_110/api/trademark-search
 *
 * Rules this file keeps:
 *   - No key, token or login reply reaches a log, an error or an answer. Errors
 *     here are built from fixed text and a short code, never from a reply body
 *     or from the error `fetch` threw, and carry no `cause`.
 *   - No redirect is followed: a redirected login would send the secret on to
 *     another address, and EUIPO redirects callers it refuses to an error page.
 *   - Our own access failing (keys not set, login refused, no subscription) is
 *     Strale's fault: `ownBudget` makes it unbilled and not a mark against the
 *     tool (lib/execution-outcome.ts).
 */

export const EUIPO = "EUIPO trade mark search";

export type EuipoEnvironment = "sandbox" | "production";

/** Both addresses of each environment as its own API description names them. */
const ADDRESSES: Record<EuipoEnvironment, { login: string; api: string }> = {
  sandbox: {
    login: "https://auth-sandbox.euipo.europa.eu/oidc/accessToken",
    api: "https://api-sandbox.euipo.europa.eu/trademark-search",
  },
  production: {
    login: "https://euipo.europa.eu/cas-server-webapp/oidc/accessToken",
    api: "https://api.euipo.europa.eu/trademark-search",
  },
};

const LOGIN_TIMEOUT_MS = 8_000;
const REQUEST_TIMEOUT_MS = 12_000;
/** For one whole call: the wait for a login, the request, and one renewal of both. */
const CALL_TIMEOUT_MS = 25_000;
const MAX_LOGIN_REPLY_BYTES = 64 * 1024;
/**
 * EUIPO's FAQ says 2 hours; its security page shows `expires_in: 28800`. The
 * shorter one is used, and only the first nine tenths of it.
 */
const MAX_TOKEN_SECONDS = 2 * 60 * 60;
/** After EUIPO refuses the login, wait before trying the same keys again. */
const REFUSED_LOGIN_PAUSE_MS = 5 * 60_000;
/** Printable, without spaces: anything else in a header makes fetch quote the value in its error. */
const HEADER_SAFE = /^[\x21-\x7e]+$/;

/** Strale's own access is the problem. The text goes to the customer, so it says whose. */
function ownAccess(detail: string, code: string): UpstreamUnavailableError {
  return new UpstreamUnavailableError(EUIPO, `${detail} This is a fault in Strale's own setup, not in your request.`, {
    code, retryable: false, ownBudget: true,
  });
}

interface Account {
  environment: EuipoEnvironment;
  id: string;
  secret: string;
}

/** Which EUIPO system is used: the sandbox unless production is named. */
export function euipoEnvironment(): EuipoEnvironment {
  const value = (process.env.EUIPO_ENVIRONMENT ?? "").trim().toLowerCase() || "sandbox";
  if (value !== "sandbox" && value !== "production") {
    throw ownAccess("access is not configured: EUIPO_ENVIRONMENT is neither sandbox nor production.", "not_configured");
  }
  return value;
}

/** What the tool answers while the sandbox is selected, whose records are samples. */
export function sandboxIsNotTheRegister(): UpstreamUnavailableError {
  return ownAccess("access to the live register is not configured: EUIPO_ENVIRONMENT is not production.", "not_configured");
}

function account(): Account {
  const environment = euipoEnvironment();
  const id = (process.env.EUIPO_CLIENT_ID ?? "").trim();
  const secret = (process.env.EUIPO_CLIENT_SECRET ?? "").trim();
  if (!id) throw ownAccess("access is not configured: EUIPO_CLIENT_ID is not set.", "not_configured");
  if (!secret) throw ownAccess("access is not configured: EUIPO_CLIENT_SECRET is not set.", "not_configured");
  if (!HEADER_SAFE.test(id)) throw ownAccess("access is not configured: EUIPO_CLIENT_ID cannot be sent as a header.", "not_configured");
  return { environment, id, secret };
}

/** A connection that failed or timed out. Only a short code is taken from the error. */
function noConnection(err: unknown): UpstreamUnavailableError {
  if (err instanceof UpstreamUnavailableError) return err;
  const e = err as { name?: unknown; cause?: { code?: unknown } } | null;
  const timedOut = e?.name === "TimeoutError" || e?.name === "AbortError";
  const code = typeof e?.cause?.code === "string" && /^[A-Z_]{3,40}$/.test(e.cause.code) ? e.cause.code : null;
  return new UpstreamUnavailableError(EUIPO, timedOut ? "no answer in time; retry shortly." : `the connection failed${code ? ` (${code})` : ""}; retry shortly.`, {
    code: timedOut ? "timeout" : code ?? "connection", retryable: true,
  });
}

export function malformed(detail: string): UpstreamUnavailableError {
  return new UpstreamUnavailableError(EUIPO, `the answer could not be used: ${detail}`, { code: "malformed", retryable: false });
}

/** Discards the body of a refused request, so that the connection is freed. */
function drop(res: Response): void {
  res.body?.cancel().catch(
    // degraded-ok: the body is unwanted and the caller throws right after; failing to cancel it changes nothing.
    () => null,
  );
}

async function jsonBody(res: Response, max: number, what: string): Promise<unknown> {
  try {
    return await readJsonWithLimit(res, max);
  } catch (err) {
    // JSON.parse quotes the text it stopped at, so its message is not passed on.
    if (err instanceof SyntaxError) throw malformed(`${what} was not JSON.`);
    if (err instanceof ResourceLimitError) throw malformed(`${what} was too large.`);
    throw noConnection(err);
  }
}

// ─── Login ───────────────────────────────────────────────────────────────────

interface Token {
  value: string;
  goodUntil: number;
}

/** One login for each environment and client ID; calls made meanwhile share it. */
const tokens = new Map<string, Promise<Token>>();
const refusedUntil = new Map<string, number>();

/** For tests. */
export function forgetEuipoLogins(): void {
  tokens.clear();
  refusedUntil.clear();
}

const loginRefused = () => ownAccess("EUIPO refused Strale's login.", "login_refused");

async function login(a: Account, key: string): Promise<Token> {
  const started = Date.now();
  let res: Response;
  try {
    // unguarded-fetch-ok: fixed EUIPO login host
    res = await fetch(ADDRESSES[a.environment].login, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT },
      body: new URLSearchParams({ client_id: a.id, client_secret: a.secret, grant_type: "client_credentials", scope: "uid" }).toString(),
      redirect: "manual",
      signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
    });
  } catch (err) {
    throw noConnection(err);
  }
  if (!res.ok) {
    drop(res);
    if ([400, 401, 403].includes(res.status)) {
      refusedUntil.set(key, Date.now() + REFUSED_LOGIN_PAUSE_MS);
      const refusal = loginRefused();
      logError("euipo-login-refused", refusal, { http_status: res.status, environment: a.environment });
      throw refusal;
    }
    throw httpUnavailable(EUIPO, res.status);
  }
  const reply = (await jsonBody(res, MAX_LOGIN_REPLY_BYTES, "the login reply")) as { access_token?: unknown; expires_in?: unknown } | null;
  const value = reply?.access_token;
  if (typeof value !== "string" || !HEADER_SAFE.test(value)) throw malformed("the login reply held no usable token.");
  const said = reply?.expires_in;
  const seconds = typeof said === "number" && said > 0 ? Math.min(said, MAX_TOKEN_SECONDS) : MAX_TOKEN_SECONDS;
  return { value, goodUntil: started + seconds * 900 };
}

async function currentToken(a: Account, rejected?: Token): Promise<Token> {
  const key = `${a.environment} ${a.id}`;
  const cached = tokens.get(key);
  if (cached) {
    const token = await cached;
    if (token !== rejected && Date.now() < token.goodUntil) return token;
    // Another call may have replaced it while this one waited.
    if (tokens.get(key) !== cached) return currentToken(a, rejected);
  }
  if (Date.now() < (refusedUntil.get(key) ?? 0)) throw loginRefused();
  const next: Promise<Token> = login(a, key).catch((err: unknown) => {
    if (tokens.get(key) === next) tokens.delete(key);
    throw err;
  });
  tokens.set(key, next);
  return next;
}

// ─── Request ─────────────────────────────────────────────────────────────────

/** GET on the API, as parsed JSON. Throws unless EUIPO answered 200 with JSON. */
export async function euipoGet(path: string, params: Record<string, string | number>): Promise<unknown> {
  const a = account();
  const address = `${ADDRESSES[a.environment].api}${path}?${Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
  const ends = Date.now() + CALL_TIMEOUT_MS;
  const within = (ms: number) => AbortSignal.timeout(Math.max(1, Math.min(ms, ends - Date.now())));
  // A login is shared between calls and has its own limit; each call waits for it only while it has time left.
  const tokenInTime = (rejected?: Token): Promise<Token> => {
    const late = within(CALL_TIMEOUT_MS);
    return Promise.race([
      currentToken(a, rejected),
      new Promise<never>((_, reject) => late.addEventListener("abort", () => reject(noConnection(late.reason)), { once: true })),
    ]);
  };
  const ask = async (token: Token): Promise<Response> => {
    try {
      // unguarded-fetch-ok: fixed EUIPO API host
      return await fetch(address, {
        headers: { Authorization: `Bearer ${token.value}`, "X-IBM-Client-Id": a.id, Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT },
        redirect: "manual",
        signal: within(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw noConnection(err);
    }
  };

  let token = await tokenInTime();
  let res = await ask(token);
  if (res.status === 401) {
    drop(res);
    token = await tokenInTime(token);
    res = await ask(token);
  }
  if (res.ok) return jsonBody(res, MAX_FETCHED_API_RESPONSE_BYTES, "the reply");
  drop(res);
  if (res.status === 401 || res.status === 403) {
    // EUIPO documents 401 for the keys and 403 for "Not registered to plan".
    const refusal = ownAccess("EUIPO did not accept Strale's access to the search.", "access_refused");
    logError("euipo-access-refused", refusal, { http_status: res.status, environment: a.environment });
    throw refusal;
  }
  throw httpUnavailable(EUIPO, res.status);
}
