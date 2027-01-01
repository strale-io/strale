/**
 * Signing in to the one mailbox, once, from a phone.
 *
 * The owner opens a link, signs in at Microsoft, and Microsoft returns a one-time
 * code to routes/mail-check.ts, which only stores it. The code is worthless on
 * its own: turning it into a sign-in needs the PKCE verifier, which exists only in
 * the memory of the waiting mail-check run. That run does it within seconds and
 * keeps the refresh token sealed. Each daily run replaces it, so it does not run
 * out while the job runs. There is no client secret that could expire.
 */
import { createHash, randomBytes } from "node:crypto";
import { readJsonWithLimit } from "../resource-limits.js";
import { MailCheckError, type MailCheckConfig } from "./config.js";

export const SIGN_IN_RETURN_URL = "https://api.strale.io/mail-check/signed-in";
/** Read and write mail. Microsoft's own text: "Does not include permission to send mail." */
export const SCOPES = "openid profile email offline_access https://graph.microsoft.com/Mail.ReadWrite";

const base64url = (bytes: Buffer) => bytes.toString("base64url");
export const hashState = (state: string): string => createHash("sha256").update(state).digest("hex");

export interface SignInLink { url: string; state: string; verifier: string }

export function makeSignInLink(config: MailCheckConfig): SignInLink {
  const state = base64url(randomBytes(32));
  const verifier = base64url(randomBytes(48));
  const url = new URL(`https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/authorize`);
  for (const [key, value] of Object.entries({
    client_id: config.clientId,
    response_type: "code",
    response_mode: "query",
    redirect_uri: SIGN_IN_RETURN_URL,
    scope: SCOPES,
    state,
    nonce: hashState(verifier),
    code_challenge: base64url(createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
    login_hint: config.mailbox,
  })) url.searchParams.set(key, value);
  return { url: url.toString(), state, verifier };
}

export interface Tokens { accessToken: string; refreshToken: string }

/** Codes that mean a person must sign in again; anything else is worth another try later. */
const SIGN_IN_AGAIN = new Set(["invalid_grant", "interaction_required", "consent_required", "login_required"]);

async function askForTokens(config: MailCheckConfig, form: Record<string, string>, doFetch: typeof fetch): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await doFetch(`https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      body: new URLSearchParams({ client_id: config.clientId, scope: SCOPES, ...form }),
    });
  } catch {
    throw new MailCheckError("sign_in_unreachable");
  }
  const body = await readJsonWithLimit<Record<string, unknown>>(res, 100_000).catch((): Record<string, unknown> => ({}));
  if (res.ok) return body;
  // Only the short error name is used: Microsoft's description names the account.
  const name = typeof body.error === "string" && /^[a-z_]{1,40}$/.test(body.error) ? body.error : `http_${res.status}`;
  throw new MailCheckError(SIGN_IN_AGAIN.has(name) ? "sign_in_needed" : `sign_in_${name}`);
}

function checkedTokens(body: Record<string, unknown>): Tokens {
  const { access_token: accessToken, refresh_token: refreshToken, scope } = body;
  if (typeof accessToken !== "string" || typeof refreshToken !== "string" || typeof scope !== "string") {
    throw new MailCheckError("sign_in_answer_incomplete");
  }
  // If the app registration is ever given the right to send, stop rather than hold it.
  if (/mail\.send/i.test(scope)) throw new MailCheckError("sign_in_can_send_mail");
  if (!/mail\.readwrite(\s|$)/i.test(scope)) throw new MailCheckError("sign_in_lacks_mail_access");
  return { accessToken, refreshToken };
}

export async function renewTokens(config: MailCheckConfig, refreshToken: string, doFetch: typeof fetch = fetch): Promise<Tokens> {
  return checkedTokens(await askForTokens(config, { grant_type: "refresh_token", refresh_token: refreshToken }, doFetch));
}

export async function redeemCode(config: MailCheckConfig, code: string, verifier: string, doFetch: typeof fetch = fetch): Promise<Tokens> {
  const body = await askForTokens(config, {
    grant_type: "authorization_code", code, redirect_uri: SIGN_IN_RETURN_URL, code_verifier: verifier,
  }, doFetch);
  const tokens = checkedTokens(body);
  // Straight from Microsoft over TLS, so the claims are compared, not the signature.
  const claims = readClaims(body.id_token);
  const who = [claims.preferred_username, claims.email].map((v) => String(v ?? "").toLowerCase());
  if (claims.aud !== config.clientId || claims.tid !== config.tenantId || claims.nonce !== hashState(verifier) || !who.includes(config.mailbox)) {
    throw new MailCheckError("sign_in_other_account");
  }
  return tokens;
}

function readClaims(idToken: unknown): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(String(idToken).split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}
