/**
 * dns-lookup and a resolver that does not answer (failed-calls round 4,
 * DEC-20261220-B layer 1). In the week to 2026-12-21, 38 of its 74 failures
 * were timeouts: one lost answer among seven queries failed the call after
 * c-ares' own ~21 seconds, a domain with dead nameservers counted against the
 * tool and could open the breaker for every caller, and a domain with only
 * mail records was told it "may not exist". Since DEC-20261223-B a
 * domain with mail or name servers and no address is a normal, billed result.
 *
 * Each case is scripted per query name and record type; the module-level
 * functions answer from the same script, so the cases also run against the
 * source before the fix.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Step = unknown[] | string | "hang";
const net = vi.hoisted(() => ({
  script: {} as Record<string, Array<unknown[] | string>>,
  asked: [] as string[],
  resolvers: [] as Array<{ options: unknown; cancelled: boolean }>,
  /** The control query: a random label directly under .com. */
  isControl: (name: string) => /^[0-9a-f]{20,}\.com$/.test(name),
}));

vi.mock("node:dns/promises", () => {
  const fail = (code: string) => Object.assign(new Error(`query ${code}`), { code });
  /** The last scripted step repeats; an unscripted query has no such record. */
  const answer = async (type: string, name: string, onCancel?: (reject: () => void) => void) => {
    const key = net.isControl(name) && net.script.control ? "control" : `${type} ${name}`;
    const nth = net.asked.filter((k) => k === `${type} ${name}`).length;
    net.asked.push(`${type} ${name}`);
    const steps = net.script[key] ?? net.script[`${type} *`] ?? ["ENODATA"];
    const step = steps[Math.min(nth, steps.length - 1)]!;
    if (step === "hang") return new Promise<never>((_, reject) => onCancel?.(() => reject(fail("ECANCELLED"))));
    if (typeof step === "string") throw fail(step);
    return step;
  };
  const types = { resolve4: "A", resolve6: "AAAA", resolveMx: "MX", resolveNs: "NS", resolveTxt: "TXT", resolveCname: "CNAME" };
  const api = Object.fromEntries(Object.entries(types).map(([fn, type]) => [fn, (name: string) => answer(type, name)]));
  class Resolver {
    private state: { options: unknown; cancelled: boolean };
    private open: Array<() => void> = [];
    constructor(options: unknown) {
      this.state = { options, cancelled: false };
      net.resolvers.push(this.state);
      for (const [fn, type] of Object.entries(types)) {
        Object.assign(this, { [fn]: (name: string) => answer(type, name, (reject) => this.open.push(reject)) });
      }
    }
    cancel() {
      this.state.cancelled = true;
      for (const reject of this.open.splice(0)) reject();
    }
  }
  return { default: { ...api, Resolver }, ...api, Resolver };
});

import { getExecutor } from "./index.js";
import "./dns-lookup.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import { sanitizeFailureReason } from "../lib/sanitize.js";
import { normalizeErrorSignature } from "../lib/failure-digest.js";
import { setCostDeadline, withCallCost } from "../lib/call-cost.js";

const D = "example.com";
const lookup = () => getExecutor("dns-lookup")!({ domain: D });
const failure = async (): Promise<Error> => {
  const result = await lookup().catch((e: unknown) => e);
  expect(result).toBeInstanceOf(Error);
  return result as Error;
};
const all = (step: Step | string) =>
  Object.fromEntries(["A", "AAAA", "MX", "NS", "TXT", "CNAME"].map((t) => [`${t} *`, [step]]));

beforeEach(() => {
  net.script = {};
  net.asked = [];
  net.resolvers = [];
});
afterEach(() => vi.useRealTimers());

describe("a lost answer is asked for again", () => {
  it("returns the full result when the second try answers, and repeats only what failed", async () => {
    net.script = { [`A ${D}`]: [["93.184.216.34"]], [`TXT ${D}`]: ["ETIMEOUT", [["v=spf1 -all"]]] };
    const { output } = await lookup();
    expect(output).toMatchObject({ a_records: ["93.184.216.34"], txt_records: ["v=spf1 -all"], has_spf: true });
    expect(net.asked.filter((k) => k === `TXT ${D}`)).toHaveLength(2);
    expect(net.asked.filter((k) => k === `A ${D}`)).toHaveLength(1);
  });

  it("asks at most twice, and never bills a partial result", async () => {
    net.script = { [`A ${D}`]: [["93.184.216.34"]], [`MX ${D}`]: ["ETIMEOUT"] };
    const err = await failure();
    expect(net.asked.filter((k) => k === `MX ${D}`)).toHaveLength(2);
    expect(outcomeFromError(err).billable).toBe(false);
  });

  it("bounds a round: a query that never answers is cancelled after 6.5 seconds", async () => {
    vi.useFakeTimers();
    net.script = { [`A ${D}`]: [["93.184.216.34"]], [`TXT ${D}`]: ["hang"] };
    const result = lookup().catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(13_100);
    const err = (await Promise.race([result, Promise.resolve("still waiting")])) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain("(ETIMEOUT)");
    expect(net.resolvers.every((r) => (r.options as { tries: number }).tries === 2)).toBe(true);
  });

  it("does not ask again when the call has too little time left", async () => {
    net.script = { [`A ${D}`]: [["93.184.216.34"]], [`TXT ${D}`]: ["ETIMEOUT", [["late"]]] };
    const err = await withCallCost(async () => {
      setCostDeadline(5_000);
      return lookup().catch((e: unknown) => e);
    }, 1);
    expect(err).toBeInstanceOf(Error);
    expect(net.asked.filter((k) => k === `TXT ${D}`)).toHaveLength(1);
  });
});

describe("whose failure it was", () => {
  const expectTargets = (err: Error) => {
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "target", counts_against_capability: false });
    expect(isUserInputError(err.message)).toBe(true);
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    expect(classifyTransactionFailure(sanitizeFailureReason(err.message))).toBe("caller_input");
    expect(normalizeErrorSignature(sanitizeFailureReason(err.message))).toContain("own nameservers gave no answer");
    expect(err.message).not.toContain(D);
  };

  it("the domain's, when the resolver answered another record type", async () => {
    net.script = { [`A ${D}`]: [["93.184.216.34"]], [`TXT ${D}`]: ["ESERVFAIL"] };
    expectTargets(await failure());
  });

  // NXDOMAIN is the normal answer to a random label; NODATA and a record count too.
  it.each([["ENOTFOUND"], ["ENODATA"], [["ns.example.net"]]])(
    "the domain's, when nothing about it answers but the control query is answered (%j)",
    async (answer) => {
      net.script = { ...all("ETIMEOUT"), control: [answer] };
      expectTargets(await failure());
    },
  );

  it("asks a control name nobody has asked before, so a cache cannot answer it", async () => {
    net.script = { ...all("ETIMEOUT"), control: ["ENOTFOUND"] };
    await failure();
    await failure();
    const names = net.asked.map((k) => k.split(" ")[1]!).filter((n) => !n.endsWith(D));
    // One per call: names of a call that go unanswered together share the question.
    expect(names).toHaveLength(2);
    expect(names.every(net.isControl)).toBe(true);
    expect(new Set(names).size).toBe(2);
  });

  it.each([
    ["the control query fails too", { ...all("ETIMEOUT") }],
    ["the control query gets SERVFAIL", { ...all("ETIMEOUT"), control: ["ESERVFAIL"] }],
    ["the resolver refuses us", { ...all("EREFUSED"), control: ["ENOTFOUND"] }],
    // A resolver that lost its upstream still answers these from its cache.
    ["only the cached name servers of .com answer", { ...all("ETIMEOUT"), "NS com": [["a.gtld-servers.net"]] }],
    ["only a cached record of the domain answers", { ...all("ETIMEOUT"), [`A ${D}`]: [["93.184.216.34"]] }],
  ])("ours and still counted, when %s", async (_label, script) => {
    net.script = script;
    const err = await failure();
    expect(outcomeFromError(err)).toMatchObject({ billable: false, counts_against_capability: true });
    expect(isUserInputError(err.message)).toBe(false);
  });
});

describe("no records", () => {
  it("a name the resolver says does not exist is settled at once, whatever else timed out", async () => {
    net.script = { ...all("ENOTFOUND"), [`MX ${D}`]: ["ETIMEOUT"] };
    const err = await failure();
    expect(err.message).toBe(`No DNS records found for "${D}". Domain may not exist.`);
    expect(net.asked.filter((k) => k === `MX ${D}`)).toHaveLength(1);
  });

  it("a domain that exists with no record of any kind is refused, unbilled, as before", async () => {
    const err = await failure();
    expect(err.message).toBe(`No DNS records found for "${D}". Domain may not exist.`);
    expect(outcomeFromError(err).billable).toBe(false);
    expect(isUserInputError(err.message)).toBe(true);
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
  });

  it("a name whose only record is its _dmarc policy has none of its own, and is refused", async () => {
    net.script = { [`TXT _dmarc.${D}`]: [[["v=DMARC1; p=none"]]] };
    expect((await failure()).message).toContain("No DNS records found");
  });
});

// DEC-20261223-B: mail or name servers are an answer worth the price; TXT or
// CNAME records alone are not.
describe("a domain that has records but no address", () => {
  const EMPTY = { a_records: [], aaaa_records: [], mx_records: [], ns_records: [], txt_records: [], cname_records: [] };
  it.each<[string, unknown[], Record<string, unknown>]>([
    ["MX", [{ priority: 10, exchange: "mx.example.net" }], { mx_records: [{ priority: 10, exchange: "mx.example.net" }] }],
    ["NS", ["ns.example.net"], { ns_records: ["ns.example.net"] }],
  ])("only %s: a normal result, with an empty list for every other type", async (type, answer, expected) => {
    net.script = { [`${type} ${D}`]: [answer] };
    const { output } = await lookup();
    expect(output).toEqual({ domain: D, has_spf: false, has_dmarc: false, ...EMPTY, ...expected });
  });

  // An alias of a name that does not exist: the CNAME query is answered, and the
  // resolver follows it for every other type and answers NXDOMAIN.
  const DEAD_ALIAS = { ...all("ENOTFOUND"), [`CNAME ${D}`]: [["gone.example.net"]] };
  it.each<[string, Record<string, Array<unknown[] | string>>, string]>([
    ["only TXT", { [`TXT ${D}`]: [[["v=spf1 -all"]]] }, "TXT"],
    ["only CNAME", { [`CNAME ${D}`]: [["alias.example.net"]] }, "CNAME"],
    ["TXT and CNAME", { [`TXT ${D}`]: [[["x"]]], [`CNAME ${D}`]: [["alias.example.net"]] }, "TXT, CNAME"],
    ["an alias of a dead name", DEAD_ALIAS, "CNAME"],
  ])("%s: refused and unbilled, as before", async (_label, script, types) => {
    net.script = script;
    const err = await failure();
    expect(err.message).toBe(`"${D}" exists but has no address: No DNS records found of type A or AAAA. It has ${types} records.`);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, counts_against_capability: false });
    expect(isUserInputError(err.message)).toBe(true);
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
  });

  it.each(["A", "AAAA", "NS", "TXT", "CNAME"])("mail servers found but the %s query unanswered: fails, never an empty list", async (type) => {
    net.script = { [`MX ${D}`]: [[{ priority: 10, exchange: "mx.example.net" }]], [`${type} ${D}`]: ["ETIMEOUT"] };
    const err = await failure();
    expect(err.message).toContain(`DNS ${type} query`);
    expect(outcomeFromError(err).billable).toBe(false);
  });

  it("mail servers found but the _dmarc query unanswered: fails, never has_dmarc: false", async () => {
    net.script = { [`MX ${D}`]: [[{ priority: 10, exchange: "mx.example.net" }]], [`TXT _dmarc.${D}`]: ["ETIMEOUT"] };
    expect(outcomeFromError(await failure()).billable).toBe(false);
  });
});
