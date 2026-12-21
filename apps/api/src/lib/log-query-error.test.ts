import { describe, expect, it, vi } from "vitest";
import pino from "pino";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { logOptions, scrubString, describeError } from "./log.js";
import { createBetterStackSink } from "./log-sink.js";

// Built at runtime so the source holds no string a secret scanner reads as a live key.
const k = (...p: string[]) => p.join("");
const CUSTOMER = "ACME-secret-invoice-4711";

function failedQuery(): DrizzleQueryError {
  const pgErr = Object.assign(new Error('null value in column "x" violates not-null constraint'), {
    name: "PostgresError", code: "23502", severity: "ERROR", routine: "ExecConstraints",
  });
  return new DrizzleQueryError(
    'insert into "transactions" ("input","output") values ($1, $2)',
    [JSON.stringify({ customer: CUSTOMER }), "out-" + CUSTOMER],
    pgErr,
  );
}

describe("a failed drizzle query never logs its bind values", () => {
  it("the fixture really carries the params in message and stack", () => {
    const e = failedQuery();
    expect(e.message).toContain(CUSTOMER);
    expect(e.stack).toContain(CUSTOMER);
  });

  it("via pino logOptions (the path logError and request loggers use)", () => {
    let output = "";
    const logger = pino(logOptions, { write: (c: string) => { output += c; } });
    logger.error({ label: "x", err: failedQuery() }, "x");
    logger.error(failedQuery());
    logger.error({ label: "x", err: describeError(failedQuery()) }, "x");
    expect(output).not.toContain(CUSTOMER);
    expect(output).toContain("23502");
  });

  it("a DrizzleQueryError with no cause is still reduced (no enumerable params)", () => {
    const e = new DrizzleQueryError("insert into t values ($1)", [CUSTOMER], undefined as never);
    let output = "";
    pino(logOptions, { write: (c: string) => { output += c; } }).error({ err: e }, "x");
    expect(output).not.toContain(CUSTOMER);
    expect(JSON.stringify(describeError(e))).not.toContain(CUSTOMER);
  });

  it("describeError (app.onError) drops the params and keeps the Postgres code", () => {
    const d = describeError(failedQuery());
    expect(JSON.stringify(d)).not.toContain(CUSTOMER);
    expect(d.message).toContain("not-null");
  });

  it("scrubString strips a params tail from any message or stack, defence in depth", () => {
    const msg = `Failed query: select 1\nparams: ${CUSTOMER},other`;
    expect(scrubString(msg)).not.toContain(CUSTOMER);
    const stack = `Error: ${msg}\n    at foo (a.js:1:1)\n    at bar (b.js:2:2)`;
    const out = scrubString(stack);
    expect(out).not.toContain(CUSTOMER);
    expect(out).toContain("at foo (a.js:1:1)");
  });

  it("the sink scrubs a line that bypassed log.ts", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(null, { status: 202 })));
    const sink = createBetterStackSink({ token: "t", host: "h.betterstackdata.com", fetchImpl, flushIntervalMs: 60_000 });
    const e = failedQuery();
    sink.write(`${JSON.stringify({ level: 50, time: 1_798_000_000_000, msg: "x", err: { message: e.message, stack: e.stack }, nested: [{ k: k("sk-ant-", "api03-abcdefghij") }] })}\n`);
    await sink.close();
    const body = String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body);
    expect(body).not.toContain(CUSTOMER);
    expect(body).not.toContain("api03-abcdefghij");
  });
});

describe("scrubString covers more key shapes", () => {
  it.each([
    k("sk-ant-", "api03-AbCdEf_123456-xyz"),
    k("re_", "AbCd1234_EfGhIjKlMnOpQrStUv"),
    k("whsec_", "AbCdEfGhIjKlMnOp1234"),
  ])("redacts %s", key => {
    const out = scrubString(`failed with ${key} here`);
    expect(out).not.toContain(key.slice(4));
    expect(out).toContain("[Redacted key]");
  });
  it("leaves ordinary identifiers alone", () => {
    expect(scrubString("re_enable_flag are_you_ok")).toBe("re_enable_flag are_you_ok");
  });
});
