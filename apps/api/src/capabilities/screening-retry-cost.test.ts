/**
 * What a screening costs when the vendor fails for a moment, and that a failed
 * lookup is never read as "no match" (2026-12-23).
 *
 * The rail's retry (lib/retry.ts executeWithTransientRetry) reran the whole
 * tool, so one HTTP 503 among five officers bought nine charged lookups for a
 * five-lookup answer. Now only the failed lookup is repeated.
 *
 * Every test runs the real executor inside the rail's own retry, against a
 * stubbed vendor. A lookup counts as charged when the vendor answered HTTP 200
 * (developers.dilisense.com, "Errors", read 2026-12-23).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getExecutor } from "./index.js";
import { executeWithTransientRetry } from "../lib/retry.js";
import "./officer-pep-screen.js";
import "./sanctions-check.js";
import "./pep-check.js";
import "./adverse-media-check.js";

type Failure = number | "reset" | "timeout" | "no-list";
type Sent = { url: string; key: string | null; status: number | null };

let sent: Sent[] = [];
const charged = () => sent.filter((s) => s.status === 200).length;
const urls = () => sent.map((s) => s.url);

const PERSON = "https://api.dilisense.com/v1/checkIndividual";
const COMPANY = "https://api.dilisense.com/v1/checkEntity";

/**
 * failures: a key found in the URL -> what the vendor does on the 1st, 2nd ...
 * request for it. Past the end of the list, or with no entry, it answers.
 * hits: the records returned for a URL containing the key.
 */
function vendor(failures: Record<string, Failure[]> = {}, hits: Record<string, unknown[]> = {}) {
  sent = [];
  const seen = new Map<string, number>();
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const entry: Sent = { url, key: new Headers(init?.headers).get("x-api-key"), status: null };
    sent.push(entry);
    const rule = Object.keys(failures).find((k) => url.includes(k));
    const n = rule === undefined ? 0 : seen.get(rule) ?? 0;
    if (rule !== undefined) seen.set(rule, n + 1);
    const failure = rule === undefined ? undefined : failures[rule][n];
    if (failure === "reset") throw new TypeError("fetch failed");
    if (failure === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    if (typeof failure === "number") {
      entry.status = failure;
      return new Response("", { status: failure });
    }
    entry.status = 200;
    const hit = Object.keys(hits).find((k) => url.includes(k));
    return Response.json(failure === "no-list" ? { total_hits: 0 } : { found_records: hit ? hits[hit] : [] });
  }));
}

type Outcome = { output?: Record<string, any>; error?: Error };

/** The tool as a customer rail runs it: the real executor inside the rail's retry. */
async function sell(slug: string, input: Record<string, unknown>): Promise<Outcome> {
  let outcome: Outcome | undefined;
  void executeWithTransientRetry(getExecutor(slug)!, input, { slug, capabilityType: "stable_api" }).then(
    (r) => { outcome = { output: r.output as Record<string, any> }; },
    (error: Error) => { outcome = { error }; },
  );
  while (!outcome) await vi.advanceTimersByTimeAsync(250);
  // Nothing may still be waiting to call the vendor once the sale is decided.
  await vi.advanceTimersByTimeAsync(10_000);
  return outcome;
}

beforeEach(() => {
  vi.stubEnv("DILISENSE_API_KEY", "test-dilisense");
  vi.stubEnv("SERPER_API_KEY", "test-serper");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const TRANSIENT: Failure[] = [429, 500, 502, 503, 504, "reset"];

describe("officer-pep-screen", () => {
  const officers = [
    { name: "Anna One", role: "Director", date_of_birth: "1970-01-31" },
    "Bo Two (Director)",
    "THREE, Cia (Director)",
    "Dan Four (Director)",
    "Eva Five (Director)",
  ];
  const LOOKUPS = [
    `${PERSON}?names=Anna+One&fuzzy_search=1&dob=31%2F01%2F1970`,
    `${PERSON}?names=Bo+Two&fuzzy_search=1`,
    `${PERSON}?names=Cia+THREE&fuzzy_search=1`,
    `${PERSON}?names=Dan+Four&fuzzy_search=1`,
    `${PERSON}?names=Eva+Five&fuzzy_search=1`,
  ];
  const pep = (name: string) => [{ name, source_id: "dilisense_pep", source_type: "PEP" }];

  it("sends one lookup per person with the same parameters as before", async () => {
    vendor();
    const { output } = await sell("officer-pep-screen", { officers });
    expect(urls()).toEqual(LOOKUPS);
    expect(sent.every((s) => s.key === "test-dilisense")).toBe(true);
    expect(output!.screened_count).toBe(5);
  });

  it.each(TRANSIENT)("five officers, one %s: five charged lookups, and only the failed one is repeated", async (failure) => {
    vendor({ "names=Anna+One": [failure] });
    const { output } = await sell("officer-pep-screen", { officers });
    expect(charged()).toBe(5);
    // The repeat is the same request, birth date and key included.
    expect(urls()).toEqual([...LOOKUPS, LOOKUPS[0]]);
    expect(sent[5].key).toBe("test-dilisense");
    expect(output).toMatchObject({ screened_count: 5, all_people_screened: true, any_pep: false });
  });

  it("reports the match that only the repeated lookup found, in the registry's order", async () => {
    vendor({ "names=Cia+THREE": [503] }, { "names=Cia+THREE": pep("Cia THREE") });
    const { output } = await sell("officer-pep-screen", { officers });
    expect(output!.any_pep).toBe(true);
    expect(output!.pep_officers).toEqual(["Cia THREE"]);
    expect(output!.results.map((r: any) => [r.name, r.is_pep])).toEqual([
      ["Anna One", false], ["Bo Two", false], ["Cia THREE", true], ["Dan Four", false], ["Eva Five", false],
    ]);
  });

  it("keeps a match already in hand when another person's lookup is repeated", async () => {
    vendor({ "names=Eva+Five": [503] }, { "names=Bo+Two": pep("Bo Two") });
    const { output } = await sell("officer-pep-screen", { officers });
    expect(output!.pep_officers).toEqual(["Bo Two"]);
    expect(charged()).toBe(5);
  });

  it("every person failing once still costs five charged lookups", async () => {
    vendor(Object.fromEntries(["Anna+One", "Bo+Two", "Cia+THREE", "Dan+Four", "Eva+Five"].map((n) => [`names=${n}`, [503]])));
    const { output } = await sell("officer-pep-screen", { officers });
    expect(charged()).toBe(5);
    expect(sent).toHaveLength(10);
    expect(output!.screened_count).toBe(5);
  });

  it.each(TRANSIENT)("a person who still fails (%s) after the repeat fails the sale: no result, and no rerun", async (failure) => {
    vendor({ "names=Dan+Four": [failure, failure, failure, failure] }, { "names=Bo+Two": pep("Bo Two") });
    const { output, error } = await sell("officer-pep-screen", { officers });
    expect(output).toBeUndefined();
    // The wording the failure taxonomy and the caller's advice read is the vendor failure itself.
    expect(error!.message).toBe(failure === "reset" ? "fetch failed" : `Dilisense screening API unavailable: HTTP ${failure}`);
    expect(urls()).toEqual([...LOOKUPS, LOOKUPS[3]]);
    expect(charged()).toBe(4);
  });

  it.each<Failure>(["timeout", 400, 403, "no-list"])("%s is not repeated, and fails the sale", async (failure) => {
    vendor({ "names=Dan+Four": [failure] });
    const { output, error } = await sell("officer-pep-screen", { officers });
    expect(output).toBeUndefined();
    expect(error).toBeInstanceOf(Error);
    expect(urls()).toEqual(LOOKUPS);
  });

  it("buys no repeat for one person once another has failed for good", async () => {
    vendor({ "names=Bo+Two": [503], "names=Dan+Four": ["timeout"] });
    const { output } = await sell("officer-pep-screen", { officers });
    expect(output).toBeUndefined();
    expect(urls()).toEqual(LOOKUPS);
  });
});

describe("sanctions-check, name that may be a person or a company", () => {
  const input = { name: "Rosneft", birth_date: "1970-01-31" };
  const LOOKUPS = [`${PERSON}?names=Rosneft&fuzzy_search=1&dob=31%2F01%2F1970`, `${COMPANY}?names=Rosneft&fuzzy_search=1`];
  const listed = [{ id: "c1", name: "Rosneft Oil Company", source_id: "eu_fsf", source_type: "SANCTION" }];

  it("sends both lookups with the same parameters as before", async () => {
    vendor();
    await sell("sanctions-check", input);
    expect(urls()).toEqual(LOOKUPS);
  });

  it.each(TRANSIENT)("company side %s once: two charged lookups, and its match is reported", async (failure) => {
    vendor({ checkEntity: [failure] }, { checkEntity: listed });
    const { output } = await sell("sanctions-check", input);
    expect(charged()).toBe(2);
    expect(urls()).toEqual([...LOOKUPS, LOOKUPS[1]]);
    expect(output).toMatchObject({ is_sanctioned: true, match_count: 1, screened_as: ["person", "company"] });
    expect(output!.matches[0]).toMatchObject({ name: "Rosneft Oil Company", matched_as: "company" });
  });

  it("person side 503 once: two charged lookups, repeated with its birth date", async () => {
    vendor({ checkIndividual: [503] });
    const { output } = await sell("sanctions-check", input);
    expect(charged()).toBe(2);
    expect(urls()).toEqual([...LOOKUPS, LOOKUPS[0]]);
    expect(output!.is_sanctioned).toBe(false);
  });

  it.each(["checkEntity", "checkIndividual"])("%s still failing after the repeat fails the sale: no clean result, no rerun", async (side) => {
    vendor({ [side]: [503, 503, 503, 503] });
    const { output, error } = await sell("sanctions-check", input);
    expect(output).toBeUndefined();
    expect(error!.message).toBe("Dilisense screening API unavailable: HTTP 503");
    expect(sent).toHaveLength(3);
    expect(charged()).toBe(1);
  });

  it.each<Failure>(["timeout", 400, "no-list"])("%s is not repeated, and fails the sale", async (failure) => {
    vendor({ checkEntity: [failure] });
    const { output } = await sell("sanctions-check", input);
    expect(output).toBeUndefined();
    expect(urls()).toEqual(LOOKUPS);
  });

  it("a name that is clearly a company: one lookup, repeated once at most", async () => {
    vendor({ checkEntity: [503] });
    expect((await sell("sanctions-check", { name: "Volvo Cars Limited" })).output!.schema).toBe("Company");
    expect(charged()).toBe(1);
    vendor({ checkEntity: [503, 503, 503] });
    expect((await sell("sanctions-check", { name: "Volvo Cars Limited" })).output).toBeUndefined();
    expect(sent).toHaveLength(2);
  });
});

describe("pep-check and adverse-media-check: one charged Dilisense lookup per search", () => {
  it("pep-check, one 503", async () => {
    vendor({ checkIndividual: [503] });
    const { output } = await sell("pep-check", { name: "Anna One" });
    expect(output!.is_pep).toBe(false);
    expect(sent).toHaveLength(2);
    expect(charged()).toBe(1);
  });

  it("adverse-media-check: one lookup per side, and a 503 is repeated once before the news search", async () => {
    vendor({}, {});
    vi.mocked(fetch).mockImplementation(async (url) => {
      sent.push({ url: String(url), key: null, status: 200 });
      return Response.json({ total_hits: 0, news_exposures: {} });
    });
    expect((await sell("adverse-media-check", { name: "Rosneft", entity_type: "company" })).output!.source).toBe("dilisense");
    expect(sent).toHaveLength(1);
    expect((await sell("adverse-media-check", { name: "Rosneft" })).output!.source).toBe("dilisense");
    expect(sent).toHaveLength(3);

    vendor({ "dilisense.com": [503, 503] });
    expect((await sell("adverse-media-check", { name: "Rosneft", entity_type: "company" })).output!.source).toBe("serper");
    expect(urls().filter((u) => u.includes("dilisense.com"))).toHaveLength(2);
    expect(urls().filter((u) => !u.includes("dilisense.com"))).toHaveLength(1);
  });
});
