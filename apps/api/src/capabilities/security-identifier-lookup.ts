import { registerCapability, type CapabilityInput } from "./index.js";
import { createCooldown, rateLimited } from "./lib/upstream-cooldown.js";
import { InputShapeError, readBoundedInt } from "../lib/capability-input.js";
import { takeUpstreamSlot } from "../lib/db-rate-limit.js";
import { logError } from "../lib/log.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { discardBody } from "../lib/safe-fetch.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";

/**
 * security-identifier-lookup — the FIGI identifiers for an ISIN, CUSIP, SEDOL,
 * ticker or FIGI, from OpenFIGI's keyless mapping API.
 *
 * What may be returned (terms read 2026-12-23, lib/vendor-terms.data.json): the
 * grant to redistribute covers "FIGI Identifiers", the 12-character strings.
 * The names, tickers, exchange codes and security types that come back beside
 * them are not named in it, and ISIN, CUSIP and SEDOL belong to others. So the
 * answer holds FIGIs and what the caller sent, and nothing else from the reply,
 * including its error text.
 *
 * Failure rule (lib/upstream-result.ts): only OpenFIGI's own "no identifier"
 * reply is a not-found answer. Everything else throws and is not billed.
 */

const API_URL = "https://api.openfigi.com/v3/mapping";
const LABEL = "OpenFIGI";
const TIMEOUT_MS = 10_000;
const DEFAULT_RATE_LIMIT_WAIT_S = 30;
const MAX_RATE_LIMIT_WAIT_S = 120;

/**
 * Without a key OpenFIGI allows 25 mapping requests a minute per IP address.
 * The shared counter uses fixed windows, and any 60 seconds touches at most
 * five 15-second ones, so four in each is at most 20. The spare five absorb
 * network delay and clock differences.
 */
export const RATE_BUDGET = { bucket: "openfigi-mapping", windowSeconds: 15, max: 4 } as const;

export const ATTRIBUTION =
  "FIGI identifiers from OpenFIGI (openfigi.com). Strale is not affiliated with or endorsed by OpenFIGI or its operator.";

export const COVERAGE_NOTE =
  "Only FIGI identifiers are returned: no security name, ticker, exchange or type. One security has a separate FIGI for " +
  "each place it trades; the share class FIGI is the one they have in common. Check that the match is the security you mean.";

const cooldown = createCooldown(LABEL);

/** Tests only: forget a rate-limit pause. */
export const resetCooldownForTests = cooldown.reset;

// ─── Check digits ────────────────────────────────────────────────────────────

/** A=10 … Z=35; digits as they are. */
function charValue(c: string): number {
  return c >= "A" ? c.charCodeAt(0) - 55 : Number(c);
}

function digitSum(n: number): number {
  return Math.floor(n / 10) + (n % 10);
}

export function isIsin(v: string): boolean {
  if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(v)) return false;
  // Luhn over the digits, each letter written as its two-digit value.
  const digits = [...v].map((c) => String(charValue(c))).join("");
  const sum = [...digits].reverse().reduce((s, d, i) => s + (i % 2 === 1 ? digitSum(Number(d) * 2) : Number(d)), 0);
  return sum % 10 === 0;
}

/** CUSIP and FIGI share one scheme: every second character doubled, digits summed. */
function doubledCheck(body: number[]): number {
  const sum = body.reduce((s, n, i) => {
    const v = i % 2 === 1 ? n * 2 : n;
    return s + digitSum(v);
  }, 0);
  return (10 - (sum % 10)) % 10;
}

export function isCusip(v: string): boolean {
  if (!/^[A-Z0-9*@#]{8}\d$/.test(v)) return false;
  const special: Record<string, number> = { "*": 36, "@": 37, "#": 38 };
  return doubledCheck([...v.slice(0, 8)].map((c) => special[c] ?? charValue(c))) === Number(v[8]);
}

export function isSedol(v: string): boolean {
  if (!/^[B-DF-HJ-NP-TV-Z0-9]{6}\d$/.test(v)) return false;
  const weights = [1, 3, 1, 7, 3, 9, 1];
  return [...v].reduce((s, c, i) => s + charValue(c) * weights[i], 0) % 10 === 0;
}

const FIGI_SHAPE = /^[B-DF-HJ-NP-TV-Z]{2}G[B-DF-HJ-NP-TV-Z0-9]{8}\d$/;

export function isFigi(v: string): boolean {
  return FIGI_SHAPE.test(v) && doubledCheck([...v.slice(0, 11)].map(charValue)) === Number(v[11]);
}

// ─── Input ───────────────────────────────────────────────────────────────────

const ID_TYPES = ["isin", "cusip", "sedol", "ticker", "figi"] as const;
type IdType = (typeof ID_TYPES)[number];

export interface SecurityQuery {
  idType: IdType;
  identifier: string;
  exchangeCode: string | null;
  micCode: string | null;
  includeUnlisted: boolean;
  limit: number;
}

const CHECKS: Record<Exclude<IdType, "ticker">, { ok: (v: string) => boolean; shape: string }> = {
  isin: { ok: isIsin, shape: "an ISIN: 12 characters ending in a correct check digit, such as US4592001014" },
  cusip: { ok: isCusip, shape: "a CUSIP: 9 characters ending in a correct check digit, such as 459200101" },
  sedol: { ok: isSedol, shape: "a SEDOL: 7 characters ending in a correct check digit, such as 2005973" },
  figi: { ok: isFigi, shape: "a FIGI: 12 characters ending in a correct check digit, such as BBG000BLNNH6" },
};

function readText(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  // A SEDOL or CUSIP can be all digits, so a number is read as its digits.
  if (typeof value !== "string" && typeof value !== "number") throw new InputShapeError(`'${field}' must be a string.`);
  const text = String(value).trim().toUpperCase();
  return text === "" ? null : text;
}

export function readQuery(input: CapabilityInput): SecurityQuery {
  const rawType = readText(input.id_type, "id_type")?.toLowerCase();
  const idType = ID_TYPES.find((t) => t === rawType);
  if (!idType) throw new InputShapeError(`'id_type' must be one of: ${ID_TYPES.join(", ")}.`);

  let identifier = readText(input.identifier, "identifier");
  if (!identifier) throw new InputShapeError("'identifier' is required: the ISIN, CUSIP, SEDOL, ticker or FIGI to look up.");

  const exchangeCode = readText(input.exchange_code, "exchange_code");
  const micCode = readText(input.mic_code, "mic_code");
  if (exchangeCode && micCode) throw new InputShapeError("'mic_code' must be left out when 'exchange_code' is given: use one of them.");
  if (exchangeCode && !/^[A-Z0-9]{2}$/.test(exchangeCode)) {
    throw new InputShapeError("'exchange_code' must be OpenFIGI's two-character code, such as US or LN. For a four-character code use 'mic_code'.");
  }
  if (micCode && !/^[A-Z0-9]{4}$/.test(micCode)) {
    throw new InputShapeError("'mic_code' must be a four-character ISO 10383 code, such as XNYS or XLON.");
  }

  if (idType === "ticker") {
    if (!/^[A-Z0-9][A-Z0-9 ./*+=\-]{0,24}$/.test(identifier)) {
      throw new InputShapeError("'identifier' must be a ticker of at most 25 letters, digits and . / - characters, such as IBM or BRK/B.");
    }
    // One ticker is used by unrelated companies on different exchanges.
    if (!exchangeCode && !micCode) {
      throw new InputShapeError("'exchange_code' (such as US) or 'mic_code' (such as XNYS) is required with a ticker: the same ticker means other securities elsewhere.");
    }
  } else {
    identifier = identifier.replace(/[\s-]/g, "");
    if (!CHECKS[idType].ok(identifier)) throw new InputShapeError(`'identifier' must be ${CHECKS[idType].shape}.`);
  }

  const unlisted = input.include_unlisted;
  if (unlisted !== undefined && unlisted !== null && typeof unlisted !== "boolean") {
    throw new InputShapeError("'include_unlisted' must be true or false.");
  }
  return {
    idType,
    identifier,
    exchangeCode,
    micCode,
    includeUnlisted: unlisted === true,
    limit: readBoundedInt(input.limit, "limit", { min: 1, max: 500, fallback: 50 }),
  };
}

// ─── OpenFIGI ────────────────────────────────────────────────────────────────

type Level = "listing" | "composite" | "share_class";

/** One request, up to three jobs: a FIGI does not say which of the three levels it is. */
export function mappingJobs(q: SecurityQuery): { level: Level | null; job: Record<string, unknown> }[] {
  const filters = {
    ...(q.exchangeCode ? { exchCode: q.exchangeCode } : {}),
    ...(q.micCode ? { micCode: q.micCode } : {}),
    ...(q.includeUnlisted ? { includeUnlistedEquities: true } : {}),
  };
  const job = (idType: string) => ({ idType, idValue: q.identifier, ...filters });
  switch (q.idType) {
    case "isin":
      return [{ level: null, job: job("ID_ISIN") }];
    case "cusip":
      // A CUSIP that starts with a letter is a CINS, which OpenFIGI types apart.
      return [{ level: null, job: job(/^[A-Z]/.test(q.identifier) ? "ID_CINS" : "ID_CUSIP") }];
    case "sedol":
      return [{ level: null, job: job("ID_SEDOL") }];
    case "ticker":
      return [{ level: null, job: job("TICKER") }];
    case "figi":
      return [
        { level: "listing", job: job("ID_BB_GLOBAL") },
        { level: "composite", job: job("COMPOSITE_ID_BB_GLOBAL") },
        { level: "share_class", job: job("ID_BB_GLOBAL_SHARE_CLASS_LEVEL") },
      ];
  }
}

export interface FigiListing {
  figi: string;
  composite_figi: string | null;
  share_class_figi: string | null;
}

function unexpected(what: string): UpstreamUnavailableError {
  return new UpstreamUnavailableError(LABEL, `the reply had an unexpected shape (${what}).`, {
    code: "unexpected_reply",
    retryable: false,
  });
}

function figiOrNull(value: unknown, what: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !FIGI_SHAPE.test(value)) throw unexpected(what);
  return value;
}

/** The rows of one job; empty only when OpenFIGI itself says there is no match. */
function readJob(reply: unknown, idType: IdType): FigiListing[] {
  const r = (reply ?? {}) as { data?: unknown; warning?: unknown; error?: unknown };
  if (Array.isArray(r.data) && r.data.length > 0) {
    return r.data.map((row: Record<string, unknown> | null) => {
      const figi = figiOrNull(row?.figi, "a FIGI");
      if (!figi) throw unexpected("a row without a FIGI");
      return {
        figi,
        composite_figi: figiOrNull(row?.compositeFIGI, "a composite FIGI"),
        share_class_figi: figiOrNull(row?.shareClassFIGI, "a share class FIGI"),
      };
    });
  }
  if (typeof r.warning === "string" && /no identifier found/i.test(r.warning)) return [];
  if (typeof r.error === "string" && /idvalue/i.test(r.error)) {
    throw new InputShapeError(`'identifier' must be a value OpenFIGI accepts as ${idType === "ticker" ? "a ticker" : idType.toUpperCase()}. It refused this one.`);
  }
  throw unexpected("no match list");
}

async function takeSlot(): Promise<void> {
  let slot: Awaited<ReturnType<typeof takeUpstreamSlot>>;
  try {
    slot = await takeUpstreamSlot(RATE_BUDGET.bucket, RATE_BUDGET.windowSeconds, RATE_BUDGET.max);
  } catch (err) {
    logError("upstream-rate-budget-unreadable", err, { provider: RATE_BUDGET.bucket });
    throw new UpstreamUnavailableError(
      LABEL,
      "Strale could not confirm its share of the published rate limit, so the call was not sent; retry shortly.",
      { code: "rate_budget_unreadable", retryable: true, cause: err, ownBudget: true },
    );
  }
  if (!slot.allowed) {
    throw rateLimited(LABEL, "Strale's share of the published rate limit is used for now, so the call was not sent.", {
      code: "rate_budget_spent",
      waitSeconds: slot.retryAfterSeconds,
      ownBudget: true,
    });
  }
}

async function askOpenFigi(jobs: Record<string, unknown>[]): Promise<unknown[]> {
  cooldown.assertOpen();
  await takeSlot();

  let reply: unknown;
  try {
    // unguarded-fetch-ok: fixed OpenFIGI host
    const res = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": STRALE_REGISTRY_USER_AGENT,
      },
      body: JSON.stringify(jobs),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 429) {
      const asked = Number(res.headers.get("retry-after"));
      const wait = Number.isInteger(asked) && asked > 0 ? Math.min(asked, MAX_RATE_LIMIT_WAIT_S) : DEFAULT_RATE_LIMIT_WAIT_S;
      await discardBody(res, "security-identifier-lookup: OpenFIGI rate limit");
      throw cooldown.start(wait);
    }
    if (!res.ok) {
      await discardBody(res, "security-identifier-lookup: OpenFIGI error status");
      throw httpUnavailable(LABEL, res.status);
    }
    reply = await readJsonWithLimit(res);
  } catch (err) {
    if (err instanceof SyntaxError) throw unexpected("not JSON");
    throw fetchUnavailable(LABEL, err);
  }
  if (!Array.isArray(reply) || reply.length !== jobs.length) throw unexpected("one answer per question");
  return reply;
}

// ─── Capability ──────────────────────────────────────────────────────────────

function distinct(values: (string | null)[]): string[] {
  return [...new Set(values.filter((v): v is string => v !== null))];
}

function summarize(q: SecurityQuery, listings: FigiListing[], shareClasses: string[], returned: number): string {
  const what = `${q.idType === "ticker" ? "ticker" : q.idType.toUpperCase()} ${q.identifier}`;
  const place = q.exchangeCode ?? q.micCode;
  const at = place ? ` on ${place}` : "";
  if (listings.length === 0) {
    const hints = [
      q.idType === "ticker" && /[.-]/.test(q.identifier) ? "write a share class with a slash, such as BRK/B" : null,
      place ? "check the exchange code, because an unknown one also gives no match" : null,
      q.includeUnlisted ? null : "set include_unlisted to true to include unlisted equities",
    ].filter(Boolean);
    return `OpenFIGI has no FIGI for ${what}${at}.${hints.length ? ` You can ${hints.join(", or ")}.` : ""}`;
  }
  const n = listings.length;
  const head = `${n} ${n === 1 ? "FIGI" : "FIGIs"} for ${what}${at}`;
  const share =
    shareClasses.length === 1
      ? `, share class ${shareClasses[0]}`
      : shareClasses.length > 1
        ? `, in ${shareClasses.length} share classes, so more than one security matches`
        : "";
  const cut = returned < n ? ` The list holds the first ${returned}; raise limit for more.` : "";
  return `${head}${share}.${cut}`;
}

registerCapability("security-identifier-lookup", async (input: CapabilityInput) => {
  const q = readQuery(input);
  const jobs = mappingJobs(q);
  const replies = await askOpenFigi(jobs.map((j) => j.job));

  const byFigi = new Map<string, FigiListing>();
  const levels: Level[] = [];
  jobs.forEach(({ level }, i) => {
    const rows = readJob(replies[i], q.idType);
    if (level && rows.length > 0) levels.push(level);
    for (const row of rows) byFigi.set(row.figi, row);
  });

  const listings = [...byFigi.values()];
  const shareClasses = distinct(listings.map((l) => l.share_class_figi));
  const composites = distinct(listings.map((l) => l.composite_figi));
  const shown = listings.slice(0, q.limit);

  return {
    output: {
      query: {
        id_type: q.idType,
        identifier: q.identifier,
        exchange_code: q.exchangeCode,
        mic_code: q.micCode,
        include_unlisted: q.includeUnlisted,
      },
      result: listings.length > 0 ? "found" : "not_found",
      summary: summarize(q, listings, shareClasses, shown.length),
      figi_level: q.idType === "figi" ? levels : null,
      share_class_figis: shareClasses.slice(0, q.limit),
      composite_figis: composites.slice(0, q.limit),
      total_share_class_figis: shareClasses.length,
      total_composite_figis: composites.length,
      total_figis: listings.length,
      returned: shown.length,
      truncated: shown.length < listings.length,
      figis: shown,
      coverage_note: COVERAGE_NOTE,
      attribution: ATTRIBUTION,
    },
    provenance: { source: "openfigi.com", fetched_at: new Date().toISOString() },
  };
});
