/**
 * domain-contact-extract and email-pattern-discover read a host name out of
 * the caller's value with `new URL(toFetchUrl(value))`. When that value is not
 * an address at all (a space inside the host), the old catch kept the raw text
 * as the host and carried on: domain-contact-extract fetched it, and
 * email-pattern-discover ran DNS lookups on it. Both now refuse it as the
 * caller's input, before any network call, which also gives the catch an
 * explicit outcome (lint:upstream-catches, promise-audit T1).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetched, dnsCalls } = vi.hoisted(() => ({ fetched: [] as string[], dnsCalls: [] as string[] }));

vi.mock("../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/safe-fetch.js")>()),
  safeFetch: vi.fn(async (url: string) => {
    fetched.push(url);
    throw new Error("network disabled in this test");
  }),
}));
vi.mock("node:dns/promises", () => {
  const record = (name: string) => vi.fn(async () => { dnsCalls.push(name); throw Object.assign(new Error("ENODATA"), { code: "ENODATA" }); });
  const api = { resolveMx: record("mx"), resolveTxt: record("txt"), resolve4: record("a"), resolve6: record("aaaa") };
  return { default: api, ...api };
});

import { getDirectExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import "./domain-contact-extract.js";
import "./email-pattern-discover.js";

async function failure(slug: string, input: Record<string, unknown>): Promise<unknown> {
  try {
    await getDirectExecutor(slug)!(input);
  } catch (err) {
    return err;
  }
  throw new Error("expected the call to be refused");
}

describe("an unparseable address is refused as the caller's input", () => {
  beforeEach(() => {
    fetched.length = 0;
    dnsCalls.length = 0;
  });

  it.each([
    ["domain-contact-extract", { domain: "stripe .com" }],
    ["email-pattern-discover", { url: "stripe .com" }],
  ])("%s refuses it unbilled and makes no network call", async (slug, input) => {
    const err = await failure(slug, input);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(outcomeFromError(err).billable).toBe(false);
    expect(fetched).toEqual([]);
    expect(dnsCalls).toEqual([]);
  });
});
