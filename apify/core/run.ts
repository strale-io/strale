/**
 * One run: takes the list, checks the addresses a few at a time and writes a
 * row for each. An address is charged only when its row holds a result.
 */
import { readAddresses, type Address } from "./addresses.js";
import { openConnection, readCertificate } from "./certificate.js";
import { byCode, Failure, toFailure, type FailureCode } from "./failures.js";
import type { Row, Tool } from "./tool.js";

/** What a run needs from where it runs. platform.ts is the real one; the tests have their own. */
export interface Platform {
  input(): Promise<Row>;
  /** Addresses (as typed) that already have a row, when the run was moved to another machine halfway. */
  finished(): Promise<Set<string>>;
  /** Writes the rows in one request, and charges for each when `paid`. */
  write(rows: Row[], paid: boolean): Promise<void>;
  /** How many more addresses the person's spending limit allows; Infinity without one. */
  affordable(): number;
  /** When the run is stopped from outside (epoch ms), or null. */
  endsAt(): number | null;
  status(message: string): Promise<void>;
}

export interface Summary {
  total: number;
  ok: number;
  failed: number;
  notStarted: number;
  message: string;
}

/** Visits to one site at the same time, however many of its pages are on the list. */
export const PER_SITE = 2;
/** Kept free at the end of a run for writing the last rows. */
const CLOSING_MS = 15_000;
const STATUS_EVERY_MS = 5_000;

const WHY_STOPPED = {
  spending_limit: "The run reached its spending limit.",
  run_time: "The run reached its time limit.",
};

export async function runTool<Options>(tool: Tool<Options>, platform: Platform): Promise<Summary> {
  const input = await platform.input();
  const options = tool.options(input);
  const addresses = readAddresses(input, tool.maxAddresses);
  const finished = await platform.finished();
  const waiting = addresses.filter((address) => !finished.has(address.input));
  const total = waiting.length;

  const count = { ok: 0, failed: 0, notStarted: 0 };
  const perSite = new Map<string, number>();
  let inFlight = 0;
  let outOfTime = false;
  let lastStatus = Date.now();

  /** The next address whose site is not already being visited often enough. */
  const take = (): Address | undefined => {
    const index = waiting.findIndex((address) => (perSite.get(siteOf(address)) ?? 0) < PER_SITE);
    return index < 0 ? undefined : waiting.splice(index, 1)[0];
  };

  const mayStart = (): boolean => {
    const endsAt = platform.endsAt();
    outOfTime ||= endsAt !== null && Date.now() + tool.addressTimeoutMs + CLOSING_MS > endsAt;
    // Every address under way may turn out to be a paid one.
    return !outOfTime && platform.affordable() > inFlight;
  };

  const checkOne = async (address: Address): Promise<void> => {
    const started = Date.now();
    const times = () => ({ checked_at: new Date(started).toISOString(), duration_ms: Date.now() - started });
    let result: Row;
    try {
      if (!address.url) throw new Failure("invalid_address");
      result = await withLimit(tool.check(address.url, options), tool.addressTimeoutMs);
    } catch (err) {
      const failure = await explain(toFailure(err), address.url);
      if (failure.code === "check_failed") console.error(`A check did not finish: ${describe(err)}`);
      await platform.write([{ ...failedRow(address, failure), ...times() }], false);
      count.failed++;
      return;
    }
    await platform.write([{ input_url: address.input, status: "ok", ...result, ...times() }], true);
    count.ok++;
  };

  const report = async (): Promise<void> => {
    if (Date.now() - lastStatus < STATUS_EVERY_MS) return;
    lastStatus = Date.now();
    await platform.status(`${count.ok + count.failed} of ${total} addresses done, ${count.failed} of them failed.`);
  };

  let wake: () => void = () => undefined;
  let broken: { err: unknown } | null = null;
  const start = (address: Address): void => {
    const site = siteOf(address);
    perSite.set(site, (perSite.get(site) ?? 0) + 1);
    inFlight++;
    void checkOne(address)
      .then(report)
      // A row that could not be written ends the run: going on would lose results.
      .catch((err: unknown) => { broken ??= { err }; })
      .finally(() => {
        inFlight--;
        perSite.set(site, perSite.get(site)! - 1);
        wake();
      });
  };

  while (waiting.length > 0 || inFlight > 0) {
    while (!broken && inFlight < tool.concurrency && waiting.length > 0 && mayStart()) {
      const next = take();
      if (!next) break;
      start(next);
    }
    // Nothing is under way and nothing may start: the money or the time is used up, or a write failed.
    if (inFlight === 0) break;
    await new Promise<void>((resolve) => { wake = resolve; });
  }
  if (broken) throw (broken as { err: unknown }).err;

  const why = WHY_STOPPED[outOfTime ? "run_time" : "spending_limit"];
  if (waiting.length > 0) {
    // In one request: Apify ends a run that has used up its limit, and soon.
    const notStarted = new Failure("not_started", why);
    await platform.write(waiting.map((address) => ({ ...failedRow(address, notStarted), checked_at: null, duration_ms: null })), false);
    count.notStarted = waiting.length;
  }

  if (total === 0) return { total, ...count, message: "Every address already had its row." };
  const parts = [`${count.ok} of ${total} ${total === 1 ? "address" : "addresses"} checked.`];
  if (count.failed) parts.push(`${count.failed} failed and ${count.failed === 1 ? "was" : "were"} not charged.`);
  if (count.notStarted) parts.push(`${count.notStarted} not started. ${why}`);
  return { total, ...count, message: parts.join(" ") };
}

const siteOf = ({ url }: Address): string => (url ? new URL(url).host : "");

/**
 * robots.txt is the first thing asked of a site, so a site nobody can connect
 * to fails there. Connecting once more, and a look at the certificate on
 * https, says what is really wrong; no page is asked for.
 */
async function explain(failure: Failure, url: string | null): Promise<Failure> {
  if (failure.code !== "robots_txt_unreadable" || !url) return failure;
  const { protocol, hostname, port } = new URL(url);
  try {
    if (protocol === "http:") {
      await openConnection(hostname, Number(port || 80));
      return failure;
    }
    const { problem } = await readCertificate(hostname, Number(port || 443));
    return (problem && byCode(problem)) || failure;
  } catch (err) {
    const reason = toFailure(err);
    return reason.code === "check_failed" ? failure : reason;
  }
}

function failedRow(address: Address, failure: { code: FailureCode; message: string }): Row {
  return { input_url: address.input, status: "failed", error_code: failure.code, error_message: failure.message };
}

/** The check, or a timeout. An abandoned check ends by its own shorter limits. */
function withLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Failure("timeout")), ms); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** For the run's log: where this tool went wrong, without the address or anything from the page. */
function describe(err: unknown): string {
  if (!(err instanceof Error)) return "unknown error";
  const code = (err as { code?: unknown }).code;
  const at = err.stack?.split("\n").find((line) => line.trim().startsWith("at "))?.trim() ?? "";
  return [err.name, typeof code === "string" ? code : "", at].filter(Boolean).join(" ");
}
