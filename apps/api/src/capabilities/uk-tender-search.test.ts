/**
 * uk-tender-search against Contracts Finder replies (no network). RECORDED
 * holds real notices as the source served them, escapes included, with their
 * descriptions withheld. FRAMEWORK is a real notice too, except its
 * description. Everything else is invented in the source's shape. The people
 * and contact details stand in for what buyers write in a description, to
 * prove that none of it is returned.
 *
 * The tool reads the whole open list and matches it itself, so every reply
 * here is a whole list: list() adds notices that match nothing here.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./uk-tender-search.js";
import { getExecutor } from "./index.js";
import {
  ATTRIBUTION,
  COVERAGE_NOTE,
  MAX_NOTICES,
  MIN_NOTICES,
  holdsListForTests,
  otherCurrency,
  plainText,
  readListWhenOlderThan,
  readTerms,
  resetListForTests,
  sameWord,
  searchableText,
  withoutContacts,
} from "./uk-tender-search.js";
import { MAX_FETCHED_API_RESPONSE_BYTES } from "../lib/resource-limits.js";
import { outcomeFromError, shouldCountAgainstCapability } from "../lib/execution-outcome.js";
import { executeWithTransientRetry } from "../lib/retry.js";
import { categorizeFailureReason, isRetryableFailure } from "../lib/trust-helpers.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

type Out = Record<string, any>;

const ALL_TYPES = ["Contract", "PreProcurement", "Pipeline"];
/** A description that matches no search below. */
const PLAIN = "See the documents.";

const notice = (over: Out = {}): Out => ({
  id: "0540e547-aeb2-4e3a-a165-8dd00c8efb30",
  noticeIdentifier: "BIP916280981",
  title: "IT and Cyber Security Services",
  description: "Contact Alex Example, alex@example.com, 020 7946 0958. Managed cyber security for schools.",
  publishedDate: "2025-06-02T10:00:00+01:00",
  deadlineDate: "2029-05-31T17:00:00+01:00",
  valueLow: 0,
  valueHigh: 0,
  postcode: "ZZ99 9ZZ",
  coordinates: "51.5,-0.1",
  noticeType: "Contract",
  noticeStatus: "Open",
  isSuitableForSme: true,
  isSuitableForVco: false,
  awardedSupplier: "WITHHELD SUPPLIER",
  organisationName: "Example Borough Council",
  cpvCodes: "72000000",
  regionText: "Any region",
  start: "2025-06-02T00:00:00+01:00",
  end: "2029-06-01T00:00:00+01:00",
  ...over,
});
const FRAMEWORK = notice({
  id: "4c8a6f7a-ea75-4463-b05a-a56c140a7582",
  noticeIdentifier: "RM3764.iii.",
  title: "Cyber Security Services 3",
  organisationName: "Government Commercial Agency",
  publishedDate: "2022-12-20T11:49:49Z",
  deadlineDate: "2029-02-11T23:59:00Z",
  valueLow: 800000000,
  valueHigh: 0,
  cpvCodes: "72500000 72600000 72800000",
  start: "2029-02-12T00:00:00Z",
  end: "2029-02-13T00:00:00Z",
});

const FILLER = Array.from({ length: MIN_NOTICES }, (_, i) =>
  notice({
    id: `filler-${i}`, noticeIdentifier: `filler-${i}`, title: "Filler", description: "Filler", organisationName: "Filler", cpvCodes: "98000000",
    regionText: "Wales", valueLow: 5000, valueHigh: 5000, noticeType: ALL_TYPES[i % 3],
  }),
);
const reply = (items: Out[]) => ({ hitCount: items.length, noticeList: items.map((item) => ({ score: 1, item })), maxHits: 1000 });
/** A whole open list with these notices in it. */
const list = (...items: Out[]) => reply([...items.map((item, i) => ({ ...item, id: items.some((o, j) => j < i && o.id === item.id) ? `${item.id}-${i}` : item.id })), ...FILLER]);
const sent: { url: string; criteria: Out; size: number; init: RequestInit }[] = [];

function serve(reply: { status?: number; body?: unknown; text?: string } | Error) {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { searchCriteria, size } = JSON.parse(String(init.body));
    sent.push({ url, criteria: searchCriteria, size, init });
    if (reply instanceof Error) throw reply;
    return new Response(reply.text ?? JSON.stringify(reply.body), { status: reply.status ?? 200 });
  });
}

const search = async (input: Record<string, unknown>) =>
  (await getExecutor("uk-tender-search")!(input)) as { output: Out; provenance: Out };
/** One search on its own: no list kept from an earlier one. */
const run = (input: Record<string, unknown>) => {
  resetListForTests();
  return search(input);
};
const failure = (input: Record<string, unknown>) => run(input).then(() => null, (e: unknown) => e);
const ids = (o: Out) => o.notices.map((n: Out) => n.reference);
const NONE_LEFT_OUT = { value_not_stated: 0, region_not_stated: 0, deadline_not_stated: 0, deadline_passed: 0, only_some_words: 0 };
const WORD_FORMS = /matched by rule: as typed, plurals, and forms in -ing and -ed.*cleaning as well as cleaner/;

beforeEach(() => {
  resetListForTests();
  sent.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("uk-tender-search", () => {
  it("[success] returns the open tenders for a phrase, newest first", async () => {
    serve({ body: list(FRAMEWORK, notice()) });
    const { output, provenance } = await run({ keywords: "Cyber Security", match: "exact_phrase" });
    expect(sent[0].url).toBe("https://www.contractsfinder.service.gov.uk/api/rest/2/search_notices/json");
    expect(sent[0].criteria).toEqual({ statuses: ["Open"], types: ALL_TYPES });
    expect(sent[0].size).toBe(MAX_NOTICES);
    expect(output).toMatchObject({
      result: "found",
      summary: '2 open tenders on Contracts Finder for the phrase "cyber security".',
      total_matches: 2,
      matches_without_filters: 2,
      matches_by_type: { tender: 2, early_engagement: 0, future_opportunity: 0 },
      open_notices_searched: MIN_NOTICES + 2,
      returned: 2,
      truncated: false,
      coverage_note: COVERAGE_NOTE,
      attribution: ATTRIBUTION,
    });
    expect(ids(output)).toEqual(["BIP916280981", "RM3764.iii."]);
    expect(output.notices[1]).toEqual({
      notice_id: "4c8a6f7a-ea75-4463-b05a-a56c140a7582",
      reference: "RM3764.iii.",
      title: "Cyber Security Services 3",
      buyer: "Government Commercial Agency",
      notice_type: "tender",
      matched_words: [{ word: "cyber security", as_typed: true, found_as: ["cyber security"], found_in: ["title", "description"] }],
      cpv_codes: ["72500000", "72600000", "72800000"],
      cpv_match: null,
      value_low_gbp: 800000000,
      value_high_gbp: null, // 0 means not stated
      value_other_currency: null,
      published_date: "2022-12-20",
      deadline: "2029-02-11T23:59:00Z",
      contract_start: "2029-02-12",
      contract_end: "2029-02-13",
      regions: ["Any region"],
      regions_total: 1,
      suitable_for_sme: true,
      suitable_for_vcse: false,
    });
    expect(output.notices[0].value_low_gbp).toBeNull();
    expect(provenance).toEqual({ source: "contractsfinder.service.gov.uk", fetched_at: output.list_read_at });
    expect(Math.abs(Date.parse(output.list_read_at) - Date.now())).toBeLessThan(60_000);
  });

  it("[success] returns no contact details, description, supplier, address or link", async () => {
    serve({
      body: list(
        notice({ title: "Cyber security, queries to alex@example.com or 020 7946 0958", noticeIdentifier: "alex@example.com" }),
      ),
    });
    const { output } = await run({ keywords: "cyber" });
    const text = JSON.stringify(output);
    expect(text).not.toMatch(/Alex|example\.com|7946|WITHHELD|ZZ99|51\.5/i);
    expect(text).not.toMatch(/https?:|www\./);
    expect(output.notices[0]).toMatchObject({
      reference: null,
      title: "Cyber security, queries to [contact removed] or [contact removed]",
    });
  });

  it("keeps only notices with every word", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "both", title: "School cleaning", description: PLAIN }),
        notice({ noticeIdentifier: "split", title: "Cleaning needed", description: "For three schools" }),
        notice({ noticeIdentifier: "one", title: "School meals", description: PLAIN }),
      ),
    });
    const { output } = await run({ keywords: "the cleaning of schools" });
    expect(ids(output)).toEqual(["both", "split"]);
    expect(output.notices[1].matched_words).toEqual([
      { word: "cleaning", as_typed: true, found_as: ["cleaning"], found_in: ["title"] },
      { word: "schools", as_typed: true, found_as: ["schools"], found_in: ["description"] },
    ]);
    expect(output.left_out).toEqual({ ...NONE_LEFT_OUT, only_some_words: 1 });
    expect(output.summary).toContain("1 more holds only some of the words and is left out; set match to any_word to see them.");
    expect(ids((await run({ keywords: "school cleaning", match: "any_word" })).output)).toEqual(["both", "split", "one"]);
  });

  it("puts notices with the CPV code or a narrower one before wider ones", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "wider", cpvCodes: "90000000", publishedDate: "2026-12-01T00:00:00Z" }),
        notice({ noticeIdentifier: "narrower", cpvCodes: "90911200" }),
        notice({ noticeIdentifier: "one of two codes", cpvCodes: "45000000 90910000" }),
        notice({ noticeIdentifier: "beside it", cpvCodes: "90920000 90500000 09100000" }),
      ),
    });
    const { output } = await run({ cpv_code: "90910000-9" });
    expect(output.notices.map((n: Out) => [n.reference, n.cpv_match])).toEqual([
      ["narrower", "code_or_narrower"],
      ["one of two codes", "code_or_narrower"],
      ["wider", "broader"],
    ]);
  });

  it("filters by region, value and deadline, and counts notices that do not state them", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "fits", regionText: "Wales,London", valueLow: 50000, valueHigh: 90000 }),
        notice({ noticeIdentifier: "anywhere", valueLow: 70000 }),
        notice({ noticeIdentifier: "elsewhere", regionText: "Scotland", valueLow: 70000 }),
        notice({ noticeIdentifier: "too big", regionText: "Wales", valueLow: 200000, valueHigh: 200000 }),
        notice({ noticeIdentifier: "too late", valueLow: 70000, deadlineDate: "2030-01-01T00:00:00Z" }),
        notice({ noticeIdentifier: "no value", regionText: "Wales" }),
        notice({ noticeIdentifier: "no region", regionText: "", valueLow: 70000 }),
        notice({ noticeIdentifier: "no deadline", valueLow: 70000, deadlineDate: null }),
      ),
    });
    const { output } = await run({ keywords: "security", region: "wales", min_value_gbp: 60000, max_value_gbp: 100000, deadline_to: "2029-05-31" });
    expect(ids(output)).toEqual(["fits", "anywhere"]);
    expect(output.left_out).toEqual({ ...NONE_LEFT_OUT, value_not_stated: 1, region_not_stated: 1, deadline_not_stated: 1 });
    expect(output.summary).toContain(
      "2 open tenders on Contracts Finder for all of: security, region Wales, value £60,000 to £100,000, deadline up to 2029-05-31. 3 more may fit but are left out",
    );
  });

  it("drops anything that is not open or not the type asked for, even if the source sends it", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "awarded", noticeStatus: "Awarded" }),
        notice({ noticeIdentifier: "early", noticeType: "PreProcurement" }),
        notice({ noticeIdentifier: "tender" }),
      ),
    });
    expect(ids((await run({ keywords: "security" })).output)).toEqual(["tender"]);
    expect(ids((await run({ keywords: "security", notice_type: "any" })).output)).toEqual(["early", "tender"]);
  });

  it("names the type it searched, and counts matches of the other types", async () => {
    const early = (n: number) => notice({ id: `early-${n}`, noticeType: "PreProcurement", valueHigh: 5000 });
    serve({ body: list(early(1), early(2), notice({ noticeType: "Pipeline", valueHigh: 9_000_000 })) });
    const { output } = await run({ keywords: "security", max_value_gbp: 10_000 });
    expect(output).toMatchObject({
      result: "not_found",
      total_matches: 0,
      matches_by_type: { tender: 0, early_engagement: 2, future_opportunity: 0 },
      left_out: { value_not_stated: 0 },
    });
    expect(output.summary).toContain(
      "No open tender on Contracts Finder for all of: security, value up to £10,000. " +
        "The same search also matches 2 open early engagement notices; set notice_type to see them.",
    );
    const any = (await run({ keywords: "security", notice_type: "any" })).output;
    expect(any.summary).toBe("3 open notices of all types on Contracts Finder for all of: security.");
  });

  it("finds a notice by its reference", async () => {
    serve({ body: list(FRAMEWORK) });
    const { output } = await run({ keywords: "RM3764" });
    expect(output.result).toBe("found");
    expect(output.notices[0].matched_words).toEqual([{ word: "rm3764", as_typed: true, found_as: ["rm3764"], found_in: ["reference"] }]);

    // Nine digits in a reference are not a phone number; a phone number there is.
    serve({ body: list(notice()) });
    expect(ids((await run({ keywords: "BIP916280981" })).output)).toEqual(["BIP916280981"]);
    serve({ body: list(notice({ noticeIdentifier: "Call 01632 960123" })) });
    expect((await run({ keywords: "960123" })).output.result).toBe("not_found");
  });

  describe("a notice is a match only when the words are found in it", () => {
    const say = (noticeIdentifier: string, title: string, over: Out = {}) => notice({ noticeIdentifier, title, description: PLAIN, ...over });

    it("LED: capitals before 'led', and never Lead", async () => {
      serve({
        body: list(
          say("small", "A clinician-led service", { publishedDate: "2026-12-01T00:00:00Z" }),
          say("capitals", "LED street lights"),
          say("plural", "Supply of LEDs"),
          say("no", "Lead contractor"),
        ),
      });
      const { output } = await run({ keywords: "LED" });
      expect(ids(output)).toEqual(["capitals", "plural", "small"]);
      expect(output.notices.map((n: Out) => n.matched_words[0])).toEqual([
        { word: "LED", as_typed: true, found_as: ["LED"], found_in: ["title"] },
        { word: "LED", as_typed: true, found_as: ["LEDs"], found_in: ["title"] },
        { word: "LED", as_typed: false, found_as: ["led"], found_in: ["title"] },
      ]);
      expect(output.summary).toContain("1 of them has a word only in another form or in small letters, which can mean something else: see found_as.");
    });

    it("any_word needs one of the words, exact_phrase all of them side by side", async () => {
      serve({ body: list(say("janitor", "Janitors for schools"), say("cleaning", "Cleaning services"), say("doors", "Fire doors"), say("apart", "Doors, fire rated")) });
      expect(ids((await run({ keywords: "cleaner janitor", match: "any_word" })).output)).toEqual(["janitor"]);
      expect(ids((await run({ keywords: "fire doors", match: "exact_phrase" })).output)).toEqual(["doors"]);
    });

    it("exact_phrase takes one word literally too, in any case, and says where other forms are found", async () => {
      serve({ body: list(say("roof", "Roof repairs"), say("roofs", "Repairs to roofs"), say("roofing", "Roofing works"), say("roofed", "Roofed areas")) });
      const { output } = await run({ keywords: "ROOF", match: "exact_phrase" });
      expect(ids(output)).toEqual(["roof"]);
      expect(output.notices[0].matched_words).toEqual([{ word: "roof", as_typed: true, found_as: ["roof"], found_in: ["reference", "title"] }]);
      expect((await run({ keywords: "roof" })).output.total_matches).toBe(4);
      const none = (await run({ keywords: "repair", match: "exact_phrase" })).output;
      expect(none.result).toBe("not_found");
      expect(none.summary).toContain("all_words also finds the words apart and in other forms");
    });

    it.each([
      ["school cleaner", "School cleaning", { only_some_words: 1 }],
      ["cleaners", "School cleaning", {}],
    ])("an empty answer for %s says which forms to try", async (keywords, title, left) => {
      serve({ body: list(say("cleaning", title)) });
      const { output } = await run({ keywords });
      expect(output).toMatchObject({ result: "not_found", total_matches: 0, notices: [], left_out: { ...NONE_LEFT_OUT, ...left } });
      expect(output.summary).toMatch(WORD_FORMS);
    });
  });

  describe("filters", () => {
    const say = (noticeIdentifier: string, over: Out = {}) => notice({ noticeIdentifier, title: "Cleaning", description: PLAIN, ...over });

    it("names every filter in force, and says when they emptied the answer", async () => {
      serve({ body: list(...Array.from({ length: 20 }, (_, i) => say(`n${i}`, { valueLow: 900_000, valueHigh: 900_000 }))) });
      const one = (await run({ keywords: "cleaning", min_value_gbp: 1, max_value_gbp: 20_000 })).output;
      expect(one).toMatchObject({ result: "not_found", matches_without_filters: 20, left_out: NONE_LEFT_OUT });
      expect(one.summary).toBe(
        "No open tender on Contracts Finder for all of: cleaning, value £1 to £20,000. 20 open tenders match without the value filter.",
      );
      const all = (
        await run({
          keywords: "cleaning", cpv_code: "90910000", region: "Wales", min_value_gbp: 1_000_000, published_from: "2026-01-01",
          deadline_from: "2027-01-01", deadline_to: "2028-01-01",
        })
      ).output;
      expect(all.summary).toBe(
        "No open tender on Contracts Finder for all of: cleaning, CPV 90910000, region Wales, value from £1,000,000, " +
          "published from 2026-01-01, deadline 2027-01-01 to 2028-01-01. " +
          "20 open tenders match without the CPV code, region, value, publication date and deadline filters.",
      );
      // The words themselves are not there, so the filters are not to blame.
      const none = (await run({ keywords: "cleaner", max_value_gbp: 20_000 })).output;
      expect(none.summary).toMatch(/^No open tender on Contracts Finder for all of: cleaner, value up to £20,000\. Words are matched by rule/);
      expect(none.matches_without_filters).toBe(0);
      const code = (await run({ cpv_code: "72000000", deadline_from: "2040-01-01" })).output;
      expect(code.summary).toBe("No open tender on Contracts Finder for CPV 72000000, deadline from 2040-01-01. 20 open tenders match without the deadline filter.");
    });

    it("counts a notice as left out only when nothing it states rules it out", async () => {
      const wales = { regionText: "Wales", valueLow: 5000, valueHigh: 5000, deadlineDate: "2028-01-10T12:00:00Z", publishedDate: "2026-06-01T12:00:00Z" };
      const query = { keywords: "cleaning", region: "Wales", max_value_gbp: 10_000, deadline_to: "2028-01-31", published_from: "2026-01-01" };
      const noValue = { valueLow: 0, valueHigh: 0 };
      const cases: [string, Out, Out][] = [
        ["fits", {}, {}],
        ["no value", noValue, { value_not_stated: 1 }],
        ["no region", { regionText: "" }, { region_not_stated: 1 }],
        ["no deadline", { deadlineDate: null }, { deadline_not_stated: 1 }],
        ["nothing stated is counted once", { ...noValue, regionText: "", deadlineDate: null }, { value_not_stated: 1 }],
        ["no value, other region", { ...noValue, regionText: "London" }, {}],
        ["no value, closes too late", { ...noValue, deadlineDate: "2029-01-01T00:00:00Z" }, {}],
        ["no region, too dear", { regionText: "", valueLow: 50_000 }, {}],
        ["no deadline, other region", { deadlineDate: null, regionText: "London" }, {}],
        ["no value, too old", { ...noValue, publishedDate: "2025-06-01T12:00:00Z" }, {}],
        ["closed", { deadlineDate: "2026-01-10T12:00:00Z" }, { deadline_passed: 1 }],
        ["closed, other region", { deadlineDate: "2026-01-10T12:00:00Z", regionText: "London" }, {}],
        ["one word, no value", { ...noValue, title: "Windows" }, {}],
        ["one word", { title: "Windows" }, {}],
        ["other type, no value", { ...noValue, noticeType: "Pipeline" }, {}],
      ];
      for (const [name, over, left] of cases) {
        serve({ body: list(say(name, { ...wales, ...over })) });
        const { output } = await run(query);
        expect([name, output.total_matches, output.left_out]).toEqual([name, name === "fits" ? 1 : 0, { ...NONE_LEFT_OUT, ...left }]);
      }
      serve({ body: list(say("some", { ...wales, title: "Windows" }), say("some, too dear", { ...wales, title: "Windows", valueLow: 50_000 }),
          say("some, no value", { ...wales, ...noValue, title: "Windows" }), say("some, closed", { ...wales, title: "Windows", deadlineDate: "2026-01-10T12:00:00Z" })) });
      expect((await run({ ...query, keywords: "window cleaning" })).output.left_out).toEqual({ ...NONE_LEFT_OUT, only_some_words: 1 });
    });

    it("a value with one end stated fits, does not fit, or is counted", async () => {
      serve({
        body: list(
          say("up to 12m", { valueLow: 0, valueHigh: 12_000_000 }),
          say("up to 8m", { valueLow: 0, valueHigh: 8_000_000 }),
          say("from 2m", { valueLow: 2_000_000, valueHigh: 0 }),
        ),
      });
      const left = async (input: Out) => {
        const { output } = await run({ keywords: "cleaning", ...input });
        return [ids(output), output.left_out.value_not_stated];
      };
      expect(await left({ max_value_gbp: 10_000_000 })).toEqual([["up to 8m", "from 2m"], 1]);
      expect(await left({ min_value_gbp: 10_000_000 })).toEqual([["up to 12m"], 1]);
      expect(await left({ max_value_gbp: 1_000_000 })).toEqual([[], 2]);
    });

    it("counts a value that is exactly the limit as within it, at both ends", async () => {
      serve({ body: list(notice({ valueLow: 50_000, valueHigh: 50_000 })) });
      const total = async (filter: Out) => (await run({ keywords: "security", ...filter })).output.total_matches;
      expect([await total({ max_value_gbp: 50_000 }), await total({ max_value_gbp: 49_999 }), await total({ min_value_gbp: 50_000 }), await total({ min_value_gbp: 50_001 })]).toEqual([1, 0, 1, 0]);
      serve({ body: list(notice({ valueLow: 0, valueHigh: 50_000 })) });
      expect([await total({ max_value_gbp: 50_000 }), await total({ max_value_gbp: 49_999 })]).toEqual([1, 0]);
      serve({ body: list(notice({ valueLow: 50_000, valueHigh: 0 })) });
      expect([await total({ min_value_gbp: 50_000 }), await total({ min_value_gbp: 50_001 })]).toEqual([1, 0]);
    });

    it("takes the first and last day whole, by the clock in the UK", async () => {
      serve({
        body: list(
          // 23:30 UTC on 30 June is 1 July in London.
          say("first", { publishedDate: "2026-06-30T23:30:00Z", deadlineDate: "2028-06-30T23:30:00Z" }),
          say("day before", { publishedDate: "2026-06-30T22:30:00Z", deadlineDate: "2028-06-30T22:30:00Z" }),
        ),
      });
      expect(ids((await run({ keywords: "cleaning", published_from: "2026-07-01" })).output)).toEqual(["first"]);
      expect(ids((await run({ keywords: "cleaning", published_from: "2026-06-30" })).output)).toEqual(["first", "day before"]);
      expect(ids((await run({ keywords: "cleaning", deadline_from: "2028-07-01" })).output)).toEqual(["first"]);
      expect(ids((await run({ keywords: "cleaning", deadline_to: "2028-06-30" })).output)).toEqual(["day before"]);
      expect((await run({ keywords: "cleaning", published_from: "2026-07-01" })).output.notices[0].published_date).toBe("2026-07-01");
    });
  });

  describe("phrases with signs in them, on notices as the source served them", () => {
    const RECORDED: Out[] = JSON.parse(readFileSync(new URL("./__fixtures__/contracts-finder-open-notices-2026-12-23.json", import.meta.url), "utf8")).notices;
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T12:00:00Z") });
      serve({ body: list(...RECORDED) });
    });
    it.each([
      ["children's services", "IT-285-6738-HCC2113140"],
      ["children\u2019s services", "IT-285-6738-HCC2113140"],
      ["Children's Services (CS) & Adult Care Services", "IT-285-6738-HCC2113140"],
      ["Enfield & Haringey", "ENFLD001-DN758068-24304138"],
      ["Enfield and Haringey Children's", "ENFLD001-DN758068-24304138"],
      ["Wigan & Leigh College", "83d3c433-492c-4ebc-9a0a-5c85bfa99d5f"],
      ["South Holland/South Kesteven", "LINCOLN001-DN779356-31446453"],
      ["South Holland / South Kesteven", "LINCOLN001-DN779356-31446453"],
      ["pickup-type vehicles", "PFRU2-2025-859"],
      ["canopy, towbar, and winch", "PFRU2-2025-859"],
      ["Newcastle-under-Lyme", "MT238725"],
      ["Newcastle under Lyme", "MT238725"],
      ["\u201cInternal Fit-out\u201d", "YPO001-DN347206-57231038"],
      ["Slipway, Dhekelia", "tender_561623/1634516"],
    ])("%s", async (keywords, reference) => {
      const { output } = await run({ keywords, match: "exact_phrase", notice_type: "any" });
      expect(ids(output)).toEqual([reference]);
      expect(ids((await run({ keywords, notice_type: "any" })).output)).toContain(reference);
    });
    it("needs the same words in the same order", async () => {
      for (const keywords of ["Haringey & Enfield", "Enfield Haringey", "children's service", "towbar winch"]) {
        expect((await run({ keywords, match: "exact_phrase", notice_type: "any" })).output.total_matches).toBe(0);
      }
    });
    it("finds every notice by its own title and reference", async () => {
      for (const n of RECORDED) {
        // Twelve words is the most a search takes.
        const title = plainText(n.title).split(" ").slice(0, 8).join(" ");
        for (const keywords of [title, n.noticeIdentifier as string]) {
          const { output } = await run({ keywords, match: "exact_phrase", notice_type: "any" });
          expect(ids(output)).toEqual([n.noticeIdentifier]);
        }
      }
    });
    it("shows the phrase as typed and as found", async () => {
      const { output } = await run({ keywords: "Enfield & Haringey", match: "exact_phrase", notice_type: "any" });
      expect(output.query.keywords).toBe("enfield & haringey");
      expect(output.summary).toBe('1 open notice of any type on Contracts Finder for the phrase "enfield & haringey".');
      expect(output.notices[0].matched_words).toEqual([
        { word: "enfield & haringey", as_typed: true, found_as: ["enfield & haringey"], found_in: ["title"] },
      ]);
    });
  });

  describe("signs other search boxes act on", () => {
    const hint = async (input: Out) => {
      serve({ body: list(notice()) });
      return (await run(input)).output.summary as string;
    };
    it.each([
      [{ keywords: '"cyber security"' }, /Quotation marks have no effect; set match to exact_phrase/],
      [{ keywords: '"cyber security" fire', match: "exact_phrase" }, /Quotation marks have no effect inside a phrase/],
      [{ keywords: "security OR audit" }, /OR is an ordinary word here, not a command; match sets how the words combine\./],
      [{ keywords: "security NOT audit" }, /NOT is an ordinary word here.*no word can be excluded/],
      [{ keywords: "secur* services" }, /A \*, \+ or - beside a word has no effect/],
      [{ keywords: "security -audit" }, /A \*, \+ or - beside a word has no effect/],
    ])("%o says so", async (input, message) => {
      expect(await hint(input)).toMatch(message);
    });
    it.each([
      { keywords: '"cyber security"', match: "exact_phrase" },
      { keywords: "managed cyber security" },
      { keywords: "security or audit" },
      { keywords: "OR and audit", match: "any_word" },
      { keywords: "BIP-916 - audit" },
    ])("%o needs no such note", async (input) => {
      expect(await hint(input)).not.toMatch(/no effect|ordinary word/);
    });
  });

  describe("joined parts are looked for side by side", () => {
    const text = (title: string) => ({ title, description: PLAIN });
    it.each([
      ["R&D", "R&D tax advice", "Road repairs, section D"],
      ["R & D", "Research (R & D)", "D and R"],
      ["R&D", "R and D work", "R D"],
      ["M&E", "M&E works", "E and M"],
      ["e-learning", "E-learning platform", "Learning about e numbers"],
      ["e-learning", "e learning", "Learning"],
      ["24/7", "A 24/7 helpdesk", "7 days, 24 vans"],
      ["AB/21/339", "Tender AB/21/339", "AB 339 of 21"],
      ["i.t.", "IT helpdesk", "Is it open"],
      ["I.t.", "i.t. helpdesk", "Is it open"],
      ["in-house", "In-house catering", "A house in town"],
    ])("%s finds '%s', not '%s'", async (keywords, yes, no) => {
      serve({ body: list(notice({ noticeIdentifier: "yes", ...text(yes) }), notice({ noticeIdentifier: "no", ...text(no) })) });
      const { output } = await run({ keywords });
      expect(ids(output)).toEqual(["yes"]);
      expect(output.summary).not.toContain("matched by rule");
    });

    it("says how to look for a joined word that is not found", async () => {
      serve({ body: list(notice({ ...text("Elearning platform") })) });
      const empty = (await run({ keywords: "e-learning" })).output;
      expect(empty.summary).toContain("e-learning is matched only with its parts side by side; also try it as one word (elearning).");
      expect((await run({ keywords: "carpark" })).output.summary).toContain("car park as well as carpark");
      expect((await run({ keywords: "elearning" })).output.total_matches).toBe(1);
    });

    it("reads a slash between words as two words, and keeps a reference together", () => {
      expect(readTerms("cleaning/maintenance").map((t) => t.text)).toEqual(["cleaning", "maintenance"]);
      expect(readTerms("2019/S 061-140763").map((t) => t.parts)).toEqual([["2019", "s"], ["061", "140763"]]);
    });
  });

  it("says so when the list is cut by limit", async () => {
    serve({ body: list(FRAMEWORK, notice()) });
    const cut = (await run({ keywords: "security", limit: 1 })).output;
    expect(cut).toMatchObject({ total_matches: 2, returned: 1, truncated: true });
    expect(cut.summary).toContain("The list holds the first 1; raise limit for more.");
  });

  describe("more matches than one call returns", () => {
    const many = Array.from({ length: 130 }, (_, i) => notice({ id: `many-${i}`, noticeIdentifier: `many-${i}` }));

    it.each([100, 101, 200])("asked for %i, it does not advise a higher limit, which would sell the same 100 again", async (limit) => {
      serve({ body: list(...many) });
      const { output } = await run({ keywords: "cyber security", limit });
      expect(output).toMatchObject({ total_matches: 130, returned: 100, truncated: true });
      expect(output.summary).toContain("The list holds the first 100, the most one call returns. To reach the others, narrow the search with region, value, dates or cpv_code.");
      expect(output.summary).not.toContain("raise limit");
    });

    it("asked for 99, it still says that a higher limit gives more", async () => {
      serve({ body: list(...many) });
      const { output } = await run({ keywords: "cyber security", limit: 99 });
      expect(output.returned).toBe(99);
      expect(output.summary).toContain("The list holds the first 99; raise limit for more.");
      expect(output.summary).not.toContain("the most one call returns");
    });

    it("says neither when all 100 fit", async () => {
      serve({ body: list(...many.slice(0, 100)) });
      const { output } = await run({ keywords: "cyber security", limit: 100 });
      expect(output).toMatchObject({ total_matches: 100, returned: 100, truncated: false });
      expect(output.summary).not.toMatch(/raise limit|the most one call returns/);
    });
  });

  it.each(["", " ", "\t"])("reads a blank value or limit (%j) as not given, like the other fields", async (blank) => {
    serve({ body: list(notice({ valueLow: 0, valueHigh: 0 }), notice({ id: "second" })) });
    const { output } = await run({ keywords: "cyber security", min_value_gbp: blank, max_value_gbp: blank, limit: blank, region: blank, deadline_to: blank });
    expect(output.query).toMatchObject({ min_value_gbp: null, max_value_gbp: null, region: null, deadline_to: null });
    expect(output).toMatchObject({ total_matches: 2, returned: 2, left_out: NONE_LEFT_OUT });
  });

  describe("IT, which is also the word 'it'", () => {
    const bothWords = notice({ noticeIdentifier: "both", title: "IT systems support", description: PLAIN });
    const catering = notice({ noticeIdentifier: "catering", title: "Catering service", description: "It must use our booking systems" });
    const dotted = notice({ noticeIdentifier: "dotted", title: "I.T. equipment", description: PLAIN });

    it.each(["IT systems", "it systems", "It systems", "I.T. systems", "i.t. systems"])("%s finds only notices that say IT and systems", async (keywords) => {
      serve({ body: list(bothWords, catering, dotted) });
      const { output } = await run({ keywords });
      expect(ids(output)).toEqual(["both"]);
      expect(output.query).toMatchObject({ keywords: "IT systems", ignored_words: [] });
      expect(output.summary).toContain("all of: IT systems");
      expect(output.summary).toContain("IT is read as information technology");
    });

    it.each(["IT", "it"])("%s alone", async (keywords) => {
      serve({ body: list(bothWords, catering, dotted) });
      expect(ids((await run({ keywords })).output)).toEqual(["both", "dotted"]);
    });

    it("is not a tender number that starts with IT", async () => {
      serve({ body: list(notice({ noticeIdentifier: "IT-379-1798", title: "Catering", description: PLAIN })) });
      expect((await run({ keywords: "IT" })).output.result).toBe("not_found");
      const byReference = (await run({ keywords: "IT-379-1798" })).output;
      expect(byReference.result).toBe("found");
      expect(byReference.summary).not.toContain("information technology");
    });

    it("any_word also finds a notice that says only IT", async () => {
      serve({ body: list(bothWords, catering, dotted) });
      expect(ids((await run({ keywords: "IT catering", match: "any_word" })).output)).toEqual(["both", "catering", "dotted"]);
    });

    it("exact_phrase needs IT in its place, within one field", async () => {
      const split = notice({ noticeIdentifier: "split", title: "Managed IT", description: "Systems for schools" });
      const other = notice({ noticeIdentifier: "other form", title: "An IT system", description: PLAIN });
      serve({ body: list(bothWords, catering, split, other) });
      expect(ids((await run({ keywords: "it systems", match: "exact_phrase" })).output)).toEqual(["both"]);
    });
  });

  it("keeps other short words that mean something", async () => {
    for (const word of ["AI", "HR", "PR", "GP", "EV"]) {
      serve({
        body: list(
          notice({ noticeIdentifier: "hit", title: `${word} services`, description: PLAIN }),
          notice({ noticeIdentifier: "miss", title: "Other services", description: PLAIN }),
        ),
      });
      sent.length = 0;
      const { output } = await run({ keywords: `${word} services` });
      expect(ids(output)).toEqual(["hit"]);
      expect(output.query.ignored_words).toEqual([]);
    }
  });

  it("lists every word it ignored, and ignores none in a phrase", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "said", title: "Supply of vehicles", description: PLAIN }),
        notice({ noticeIdentifier: "not said", title: "Supply and hire of vehicles", description: PLAIN }),
      ),
    });
    const words = (await run({ keywords: "the supply of the vehicles" })).output;
    expect(words.query).toMatchObject({ keywords: "supply vehicles", ignored_words: ["the", "of"] });
    expect(words.summary).toContain("Common words not searched for: the, of.");
    expect(ids(words)).toEqual(["said", "not said"]);

    serve({ body: list(notice({ noticeIdentifier: "said", title: "Supply of vehicles", description: PLAIN })) });
    const phrase = (await run({ keywords: "supply of vehicles", match: "exact_phrase" })).output;
    expect(ids(phrase)).toEqual(["said"]);
    expect(phrase.query.ignored_words).toEqual([]);
  });

  it("reads the source's year 1 as not stated, in every date", async () => {
    const unset = "0001-01-01T00:00:00Z";
    serve({ body: list(notice({ deadlineDate: unset, start: unset, end: unset, publishedDate: unset })) });
    const [n] = (await run({ keywords: "security" })).output.notices;
    expect(n).toMatchObject({ deadline: null, contract_start: null, contract_end: null, published_date: null });
    const filtered = (await run({ keywords: "security", deadline_to: "2030-01-01" })).output;
    expect(filtered).toMatchObject({ total_matches: 0, left_out: { deadline_not_stated: 1, deadline_passed: 0 } });
  });

  it("reads a value of £1 or less as not stated, which is what buyers type to fill the field", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "penny", valueLow: 0.01, valueHigh: 0.01 }),
        notice({ noticeIdentifier: "one", valueLow: 1, valueHigh: 1 }),
        notice({ noticeIdentifier: "from one", valueLow: 1, valueHigh: 8000 }),
        notice({ noticeIdentifier: "two", valueLow: 2, valueHigh: 2 }),
      ),
    });
    const all = (await run({ keywords: "security" })).output;
    expect(all.notices.map((n: Out) => [n.reference, n.value_low_gbp, n.value_high_gbp])).toEqual([
      ["penny", null, null],
      ["one", null, null],
      ["from one", null, 8000],
      ["two", 2, 2],
    ]);
    const { output } = await run({ keywords: "security", max_value_gbp: 10_000 });
    expect([ids(output), output.left_out.value_not_stated]).toEqual([["from one", "two"], 2]);
  });

  it("leaves out and counts a notice whose deadline has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T12:00:00Z") });
    serve({
      body: list(
        notice({ noticeIdentifier: "passed", deadlineDate: "2027-01-01T11:59:00Z" }),
        notice({ noticeIdentifier: "today", deadlineDate: "2027-01-01T12:01:00Z" }),
      ),
    });
    const { output } = await run({ keywords: "security" });
    expect(ids(output)).toEqual(["today"]);
    expect(output.left_out.deadline_passed).toBe(1);
    expect(output.summary).toContain("1 more left out because the deadline has passed");
  });

  it("does not call a euro value pounds", async () => {
    serve({ body: list(notice({ description: "The currency of this project is Euro (€). Security works.", valueLow: 600000 })) });
    expect((await run({ keywords: "security" })).output.notices[0]).toMatchObject({
      value_low_gbp: null,
      value_high_gbp: null,
      value_other_currency: { currency: "EUR", low: 600000, high: null },
    });
    expect((await run({ keywords: "security", min_value_gbp: 1 })).output).toMatchObject({ total_matches: 0, left_out: { value_not_stated: 1 } });
    expect(otherCurrency("Budget €50,000")).toBe("EUR");
    expect(otherCurrency("Currency: US dollars")).toBe("USD");
    for (const pounds of [
      "Euro 6 vehicles",
      "£50,000 (about €58,000)",
      "European partners",
      "The currency must be pounds sterling, not euros",
      "Bids in GBP; the currency exchange risk in euros is ours",
      "The currency is not euros",
      "Turnover over €2m required; value 100k GBP",
    ]) {
      expect(otherCurrency(pounds)).toBeNull();
    }
    expect(otherCurrency("The currency will be in euros")).toBe("EUR");
  });

  it("does not match a piece of an email address or phone number", async () => {
    serve({ body: list(notice()) });
    for (const keywords of ["7946", "0958", "com"]) {
      const { output } = await run({ keywords });
      expect([output.result, output.notices, output.left_out]).toEqual(["not_found", [], NONE_LEFT_OUT]);
    }
    serve({ body: list(notice({ description: "Write to a.sample@mail.test or b.sample @ mail.test" })) });
    for (const match of ["all_words", "any_word", "exact_phrase"]) {
      expect((await run({ keywords: "sample", match })).output.result).toBe("not_found");
    }
    // The words on either side of a contact detail are not a phrase, and the gap cannot be searched for.
    serve({ body: list(notice({ title: "Works", description: "Please call 020 7946 0958 before Friday" })) });
    expect((await run({ keywords: "call before friday", match: "exact_phrase" })).output.result).toBe("not_found");
    expect((await run({ keywords: "works \uFFFC", match: "exact_phrase" })).output.result).toBe("found");
  });

  describe("numbers in a description", () => {
    const DESCRIPTION =
      "Follows 2023/S 000-027917 and 098765-2026. Runs 01/04/2027 - 31/03/2030, or 2027-2032 with 2024/2025 as year one. Built to 1090-2:2018 " +
      "under 2015/102 for \u00a312,000,000. Portal reference tender_123456/1234567. Stores 12345678901 and 960123 456.";
    const NOTE = /^No open tender .* Numbers of eight or more digits in descriptions are not searched, because they can be phone numbers/;
    const find = async (keywords: string, match: string, description = DESCRIPTION) => {
      serve({ body: list(notice({ title: "Works", description })) });
      return (await run({ keywords, match })).output;
    };

    it.each([
      "2023/S 000-027917", "000-027917", "027917", "098765-2026", "01/04/2027", "31/03/2030", "2027-2032", "2032", "2024/2025", "2025", "1090-2:2018",
      "2015/102", "\u00a312,000,000", "tender_123456/1234567",
    ])("%s is found, by phrase and by word", async (keywords) => {
      for (const match of ["exact_phrase", "all_words", "any_word"]) {
        const output = await find(keywords, match);
        expect([match, output.result, output.notices[0]?.matched_words[0].found_in]).toEqual([match, "found", ["description"]]);
      }
    });

    it.each(["12345678901", "960123 456", "960123456"])("%s is not searched there, and the answer says so", async (keywords) => {
      for (const match of ["exact_phrase", "all_words"]) {
        const output = await find(keywords, match);
        expect(output.result).toBe("not_found");
        expect(output.summary).toMatch(NOTE);
        expect(output.summary).not.toContain("A phrase is matched exactly as written");
      }
    });

    it("says so as well when the number is found in a title, and not for words or a year that is found", async () => {
      serve({ body: list(notice({ title: "Works 12345678901", description: PLAIN })) });
      expect((await run({ keywords: "12345678901" })).output).toMatchObject({ result: "found", summary: expect.stringContaining("in descriptions are not searched") });
      expect((await find("zzqxqv", "all_words")).summary).not.toContain("eight or more digits");
      expect((await find("2032", "all_words")).summary).not.toContain("eight or more digits");
    });

    it("no part of a number that can be a phone number is matched", async () => {
      // None of these is caught as a phone number, for want of a 0, a + or a word for calling before it.
      for (const [number, part] of [["1632 960 123", "1632"], ["1632-960123", "960123"], ["20 7946 0958", "7946"], ["12345678", "12345678"]]) {
        const output = await find(part, "any_word", `Office ${number} weekdays`);
        expect([number, output.result, NOTE.test(output.summary)]).toEqual([number, "not_found", true]);
        expect((await find("office weekdays", "all_words", `Office ${number} weekdays`)).result).toBe("found");
      }
    });
  });

  it("finds a ten-digit notice number that starts with 0 by title and reference", async () => {
    serve({ body: list(notice({ title: "Works after 098765-2026", noticeIdentifier: "098765-2026", description: PLAIN })) });
    for (const match of ["exact_phrase", "all_words"]) {
      const { output } = await run({ keywords: "098765-2026", match });
      expect(output.notices[0]).toMatchObject({ title: "Works after 098765-2026", reference: "098765-2026", matched_words: [{ found_in: ["reference", "title"] }] });
    }
  });

  it("[not-found] a whole list without the words is an answer that names what was not searched", async () => {
    serve({ body: list(notice()) });
    const { output } = await run({ keywords: "zzqxqv" });
    expect(output).toMatchObject({ result: "not_found", total_matches: 0, notices: [], truncated: false });
    expect(output.summary).toMatch(/^No open tender on Contracts Finder for all of: zzqxqv\. Words are matched by rule/);
    expect(output.left_out).toEqual(NONE_LEFT_OUT);
    expect(output.coverage_note).toContain("Find a Tender is not searched");
  });

  const failures: [string, Parameters<typeof serve>[0], string][] = [
    ["a server error", { status: 500, body: {} }, "HTTP 500"],
    ["a timeout", Object.assign(new Error("timed out"), { name: "TimeoutError" }), "timeout"],
    ["a page that is not JSON", { text: "<html>Sorry, there is a problem</html>" }, "unexpected_reply"],
    ["a null reply", { text: "null" }, "unexpected_reply"],
    ["a reply without a list", { body: { hitCount: 0 } }, "unexpected_reply"],
    ["a count without its notices", { body: { hitCount: 7, noticeList: [] } }, "unexpected_reply"],
    ["an empty list, which the source never has", { body: { hitCount: 0, noticeList: [], maxHits: 1000 } }, "unexpected_reply"],
    ["far fewer notices than it has", { body: reply(FILLER.slice(1)) }, "unexpected_reply"],
    ["the same notice twice", { body: reply([...FILLER, FILLER[0]]) }, "unexpected_reply"],
    ["fewer notices than it counted", { body: { ...list(), hitCount: MIN_NOTICES + 1 } }, "unexpected_reply"],
    ["more notices than it counted", { body: { ...list(notice()), hitCount: MIN_NOTICES } }, "unexpected_reply"],
    ["more notices than one reply holds", { body: { ...list(), hitCount: MAX_NOTICES + 1 } }, "list_capped"],
    ["notices in another shape", { body: list({ name: "x" }) }, "unexpected_reply"],
    ["notices that all have another status", { body: reply(FILLER.map((n) => ({ ...n, noticeStatus: "Live" }))) }, "unexpected_reply"],
    ["one notice of an unknown type", { body: list(notice(), notice({ noticeType: "Tender" })) }, "unexpected_reply"],
    ...(["description", "noticeIdentifier", "organisationName", "cpvCodes", "regionText", "valueLow", "valueHigh", "publishedDate", "deadlineDate",
      "start", "end", "isSuitableForSme", "isSuitableForVco"] as const).map(
      (field): [string, Parameters<typeof serve>[0], string] => [
        `${field} under another name`,
        { body: reply(FILLER.map(({ [field]: value, ...n }) => ({ ...n, [`${field}2`]: value }))) },
        "unexpected_reply",
      ],
    ),
    ...(
      [
        ["descriptions", { description: "" }],
        ["buyers", { organisationName: null }],
        ["CPV codes", { cpvCodes: "cleaning" }],
        ["regions", { regionText: "" }],
        ["values", { valueLow: "5000", valueHigh: "5000" }],
        ["deadlines", { deadlineDate: "31/12/2027" }],
      ] as [string, Out][]
    ).map(([name, over]): [string, Parameters<typeof serve>[0], string] => [
      `${name} that are all empty or unreadable`,
      { body: reply(FILLER.map((n) => ({ ...n, ...over }))) },
      "unexpected_reply",
    ]),
  ];
  it.each(failures)("[upstream-failure] %s fails unbilled and never reads as no tenders", async (_name, reply, code) => {
    serve(reply);
    const err = await failure({ keywords: "security" });
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as UpstreamUnavailableError).code).toBe(code);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider" });
  });

  it("returns and counts a repeated notice once when the list is otherwise whole", async () => {
    serve({ body: { ...reply([notice(), ...FILLER, notice({ id: ` ${notice().id} ` })]), hitCount: MIN_NOTICES + 1 } });
    const { output } = await run({ keywords: "cyber security" });
    expect([output.total_matches, output.notices.length, output.open_notices_searched]).toEqual([1, 1, MIN_NOTICES + 1]);
    expect(output.matches_by_type.tender).toBe(1);
  });

  it("[upstream-failure] a reply over the size limit is the source's failure, not a fault in an input the tool has not got", async () => {
    serve({ text: " ".repeat(MAX_FETCHED_API_RESPONSE_BYTES + 1) });
    const err = (await failure({ keywords: "security" })) as Error;
    expect(err).toMatchObject({ code: "list_too_large", retryable: false });
    expect(err.message).toBe("Upstream unavailable: Contracts Finder: its list of open notices was larger than expected.");
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider", counts_against_capability: true });
    expect(shouldCountAgainstCapability(err)).toBe(true);
    expect(isRetryableFailure(categorizeFailureReason(err.message))).toBe(true);
  });

  it("[upstream-failure] a list too long for one reply is not taken for a status code by the breaker", async () => {
    for (const hitCount of [1301, 1401, 1403, 1404, 1429, 1502]) {
      serve({ body: { ...list(), hitCount } });
      const err = (await failure({ keywords: "security" })) as Error;
      expect(err).toMatchObject({ code: "list_capped" });
      expect(isRetryableFailure(categorizeFailureReason(err.message))).toBe(true);
    }
  });

  it.each([403, 429])("[upstream-failure] a rate-limit refusal (%i) holds calls for the five minutes the source asks for", async (status) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const later = () => search({ keywords: "security" }).then(() => null, (e: unknown) => e as Error);
    serve({ status, body: {} });
    const first = (await later())!;
    expect(first).toMatchObject({ code: "rate_limited", retryable: false });
    // The breaker reads a 403 in the message as a login failure.
    expect(first.message).not.toMatch(/40[13]|429/);
    expect(first.message).toContain("Try again in 300 seconds.");
    expect(outcomeFromError(first)).toMatchObject({ billable: false, counts_against_capability: true });

    serve({ body: list(notice()) });
    const held = (await later())!;
    expect(held).toMatchObject({ code: "source_resting", ownBudget: true });
    expect(outcomeFromError(held)).toMatchObject({ billable: false, counts_against_capability: false });
    vi.setSystemTime(Date.now() + 299_000);
    expect((await later())!.message).toContain("Try again in 1 seconds.");
    expect(await readListWhenOlderThan(0)).toBe("resting");
    expect(sent).toHaveLength(1);

    vi.setSystemTime(Date.now() + 2_000);
    expect((await search({ keywords: "security" })).output.result).toBe("found");
  });

  const bad: [string, Record<string, unknown>, RegExp][] = [
    ["nothing to search for", {}, /Provide 'keywords'/],
    ["only common words", { keywords: "the for of" }, /more than common words/],
    ["a letter on its own", { keywords: "C" }, /single letter on its own/],
    ["a letter beside a word", { keywords: "vitamin C" }, /single letter on its own \("c"\)/],
    ["C++, which would be searched as the letter C", { keywords: "C++ developer", match: "exact_phrase" }, /C\+\+ or C#/],
    ["C#", { keywords: "c#" }, /C\+\+ or C#/],
    ["an email address", { keywords: "alex@example.com" }, /not an email address or phone number/],
    ["a phone number", { keywords: "020 7946 0958" }, /not an email address or phone number/],
    ["keywords that are not text", { keywords: ["cleaning"] }, /'keywords' must be a string/],
    ["a short CPV code", { cpv_code: "9091" }, /'cpv_code' must be 8 digits/],
    ["an unknown region, which the source would ignore", { keywords: "roads", region: "Midlands" }, /'region' must be one of/],
    ["an unknown match", { keywords: "roads", match: "fuzzy" }, /'match' must be one of/],
    ["an unknown notice type", { keywords: "roads", notice_type: "award" }, /'notice_type' must be one of/],
    ["a date that does not exist", { keywords: "roads", deadline_to: "2027-02-30" }, /'deadline_to' must be a date/],
    ["dates in the wrong order", { keywords: "roads", deadline_from: "2027-02-01", deadline_to: "2027-01-01" }, /must be on or before/],
    ["values in the wrong order", { keywords: "roads", min_value_gbp: 10, max_value_gbp: 5 }, /must be at most/],
    ["a negative value", { keywords: "roads", min_value_gbp: -1 }, /amount in pounds/],
  ];
  it.each(bad)("[bad-input] refuses %s before any request", async (_name, input, message) => {
    serve({ body: list(notice()) });
    const err = await failure(input);
    expect((err as Error).message).toMatch(message);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
    expect(sent).toHaveLength(0);
  });

  describe("two forms of a word: plurals, -ing and -ed", () => {
    const joined = `tax/taxes box/boxes bus/buses gas/gases lens/lenses ev/evs gp/gps tree/trees church/churches glass/glasses
      tie/ties taxi/taxis fly/flies supply/supplies supply/supplied supply/supplying woman/women child/children house/housing
      clean/cleaning cleaned/cleaning model/modelling travel/travelling control/controlled plan/planning wall/walling care/caring
      cares/caring hire/hiring fire/firing site/sited bid/bidding bed/bedding fit/fitting build/buildings service/servicing
      manage/managed process/processing agree/agreed kerb/kerbing dry/drying staff/staffing`.split(/\s+/);
    // Another word, or a form the rule does not know. The answer says which forms it matches.
    const apart = `office/officer car/caring cars/caring plan/planes sit/siting bar/bared news/new goods/good customs/custom ups/up hrs/hr
      unit/united even/evening manager/management electric/electrical community/communication flower/flow server/serving organ/organic
      cleaner/cleaning build/built analysis/analyses led/lead bus/us gas/ga ons/on`.split(/\s+/);
    const finds = async (a: string, b: string) => {
      serve({ body: list(notice({ title: `School ${b}`, description: PLAIN })) });
      return (await run({ keywords: `school ${a}` })).output.total_matches === 1;
    };

    it.each(joined.map((p) => p.split("/")))("%s and %s find each other", async (a, b) => {
      expect([sameWord(a, b), sameWord(b, a), await finds(a, b), await finds(b, a)]).toEqual([true, true, true, true]);
    });
    it.each(apart.map((p) => p.split("/")))("%s and %s do not", (a, b) => {
      expect([sameWord(a, b), sameWord(b, a)]).toEqual([false, false]);
    });
    it("matches each word exactly, in any case, and an accent however it is written", async () => {
      expect([await finds("bus", "BUS"), await finds("caf\u00e9", "cafe\u0301"), await finds("cafe\u0301", "caf\u00e9")]).toEqual([true, true, true]);
    });
    it("shows the form it found", async () => {
      serve({ body: list(notice({ title: "Planned works on minibuses and buses", description: PLAIN })) });
      const { output } = await run({ keywords: "bus planning" });
      expect(output.notices[0].matched_words).toEqual([
        { word: "bus", as_typed: true, found_as: ["buses"], found_in: ["title"] },
        { word: "planning", as_typed: false, found_as: ["planned"], found_in: ["title"] },
      ]);
      expect(output.summary).toContain("It has a word only in another form");
      expect(output.summary).toMatch(WORD_FORMS);
    });
  });

  describe("contact details, however they are typed", () => {
    // Written as code points, so the invisible and look-alike characters can be seen here.
    const contacts: [string, string][] = [
      ["en dashes", "020\u20137946\u20130958"],
      ["non-breaking hyphens", "020\u20117946\u20110958"],
      ["a slash", "07700/900123"],
      ["a letter before it", "T07700900123"],
      ["a word before it", "Tel02079460958"],
      ["44 without a plus", "447700900123"],
      ["44 with spaces", "44 20 7946 0958"],
      ["full-width digits", "\uff10\uff12\uff10 7946 0958"],
      ["zero-width spaces in a number", "0770\u200b0900\u200b123"],
      ["a full-width @", "a.sample\uff20council.gov.uk"],
      ["a zero-width space in an address", "a.sample\u200b@council\u200b.gov.uk"],
      ["a soft hyphen", "a.sam\u00adple@council.gov.uk"],
      ["an accented domain", "a.sample@caf\u00e9.example"],
      ["'at' as a word", "sample at council.gov.uk"],
      ["'at' and 'dot'", "sample [at] council [dot] gov [dot] uk"],
      ["(a) for @", "a.sample(a)council.gov.uk"],
      ["an extension", "020 7946 0958 ext 12"],
      ["a second number after a slash", "01632 960001 / 960002"],
      ["a second number after 'or'", "01632 960001 or 960002"],
      ["two numbers and a slash", "020 7946 0958 / 01632 960001".replace(" / ", "/")],
      ["a space after every digit", "0 7 7 0 0 9 0 0 1 2 3"],
      ["middle dots", "07700\u00b7900\u00b7123"],
      ["dots", "07.700.900.123"],
      ["underscores", "07700_900_123"],
      ["a comma", "01632,960001"],
      ["a colon", "01632:960001"],
      ["the country code in brackets", "(+44) 1632 960001"],
      ["the country code and dots", "+44.1632.960001"],
      ["no area code", "7946 0958"],
      ["a short free number", "0800 1111"],
      ["dashes in pairs, as a date has them", "020-79-46-09-58"],
      ["dashes that start as a date does", "01-63-29-60-001"],
      ["Arabic digits", "\u0660\u0667\u0667\u0660\u0660 \u0669\u0660\u0660\u0661\u0662\u0663"],
      ["Devanagari digits", "\u0966\u0967\u096c\u0969\u0968 \u096f\u096c\u0966\u0966\u0966\u0967"],
      ["&commat; for @", "a.sample&commat;council.gov.uk"],
      ["&commat; escaped twice", "a.sample&amp;commat;council&amp;period;gov.uk"],
      ["spaces around the signs of an address", "sample @ council . gov . uk"],
      ["a letter and a colon before a short number", "T: 960001"],
    ];
    it.each(contacts)("%s: blanked, never matched, refused as a search", async (_name, contact) => {
      const typed = plainText(contact);
      // A word or letter written against the number stays: "Tel[contact removed]".
      expect(withoutContacts(`Call ${typed} today`)).toMatch(/^Call (?:T|Tel|T: )?\[contact removed\](?:\/\[contact removed\])? today$/);
      const blanked = withoutContacts(`Call ${typed}`);
      serve({
        body: list(
          notice({ title: `Lifts, call ${contact}`, organisationName: `Lifts, call ${contact}`, noticeIdentifier: `Call ${contact}`, description: `Lifts, call ${contact}` }),
        ),
      });
      const { output } = await run({ keywords: "lifts" });
      expect(output.notices[0]).toMatchObject({ title: `Lifts, ${blanked.replace("Call", "call")}`, buyer: `Lifts, ${blanked.replace("Call", "call")}`, reference: null });
      for (const keywords of ["900123", "0958", "960001", "960002", "1111", "sample council"]) expect((await run({ keywords })).output.total_matches).toBe(0);

      sent.length = 0;
      expect(((await failure({ keywords: `call ${typed}` })) as Error).message).toMatch(/not an email address or phone number/);
      expect(sent).toHaveLength(0);
    });

    it("blanks a short number after a word for calling and a name, and refuses it as a search", async () => {
      for (const start of ["Call Jo on", "phone Jo O'Sample-Smith on", "contact the site office on:"]) {
        for (const number of ["960001", "960 001", "960001 or 960002"]) {
          expect(withoutContacts(`${start} ${number} today`)).toBe(`${start} [contact removed] today`);
          expect(searchableText(notice({ description: `${start} ${number} today` })).description).not.toMatch(/\d/);
          expect(((await failure({ keywords: `${start} ${number}` })) as Error).message).toMatch(/not an email address or phone number/);
        }
      }
    });

    it("blanks a UK number written against a name, and keeps the name", () => {
      for (const number of ["02079460958", "0163296001", "020 7946 0958", "01632960001", "01632-960-001"]) {
        expect(withoutContacts(`Ask Smith${number} today`)).toBe("Ask Smith[contact removed] today");
        expect(searchableText(notice({ description: `Ask Smith${number} today` })).description).not.toMatch(/\d/);
      }
    });

    it("blanks both of two numbers with a slash between them", () => {
      expect(withoutContacts("Call 020 7946 0958/020 7946 0959")).toBe("Call [contact removed]/[contact removed]");
    });

    it("blanks a number after a word for calling, also when it is shaped like a notice number", () => {
      for (const text of ["Tel. no. 960123-2026", "Phone 960123-2026", "Call us on 960123-2026"]) expect(withoutContacts(text)).toContain("[contact removed]");
    });

    it("leaves other text exactly as it was", () => {
      for (const text of [
        "Works \u2013 phase 2 \u00bd", "Opens 01/02/2026 12:00", "2019/S 061-140763", "DN 700/900 pipes", "Meet at St. Mary's", "Care at Home",
        "Apply at www.example.gov.uk", "Lot 44 1234", "ref 2024/0123", "PR012345", "Framework 2026-2030",
        "098765-2026", "Notice 098765-2026", "2026/S 000-098765", "Call 2026-2030", "Open call 01/02/2026", "Call for 100000 meals", "09.30 1/2/2026", "Lots 0, 1, 2, 3, 4", "\u00a30 - \u00a3100,000,000", "tender_561623/1634516",
        "ccs0123456789-001", "ABC0123456789", "ccs01234567890", "Smith0207", "Smith012345678901", "IT-379-1798-T: 1234 - 567", "T: 100,000 items", "P: 2026-2030", "Part T: 01/02/2026", "T: 12345",
        "Call off contract on 960001", "Call for bids on 960001", "Contact centre on 960001", "Call opens on 01/02/2026", "Call closes on 2026-2030",
        "Call Jo on 2023/S 000-027917", "Recall Jo on 960001", "Call us about spending on 100,000 homes",
      ]) {
        expect(withoutContacts(text)).toBe(text);
      }
    });
  });

  describe("one list for every caller", () => {
    const MINUTE = 60_000;
    beforeEach(() => {
      resetListForTests();
      vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
    });
    const settle = (p: Promise<unknown>) => p.then((v) => v as { output: Out }, (e: unknown) => e as Error);
    /** The source answers only when told to. */
    const serveSlowly = () => {
      const answer: ((body: unknown) => void)[] = [];
      vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
        sent.push({ url: _url, criteria: {}, size: 0, init });
        return new Promise((done) => answer.push((body) => done(new Response(JSON.stringify(body)))));
      });
      return answer;
    };

    it("ten searches in a batch, five at a time, all answer from one read", async () => {
      const answer = serveSlowly();
      const words = Array.from({ length: 10 }, (_, i) => `word${i}`);
      const results: Out[] = [];
      let next = 0;
      const batch = Promise.all(Array.from({ length: 5 }, async () => { while (next < words.length) results.push((await search({ keywords: words[next++] })).output); }));
      await vi.advanceTimersByTimeAsync(8_000);
      expect(sent).toHaveLength(1);
      answer[0](list(notice({ title: "word7" })));
      await batch;
      expect(results).toHaveLength(10);
      expect(results.filter((o) => o.result === "found").map((o) => o.query.keywords)).toEqual(["word7"]);
      expect(sent).toHaveLength(1);
    });

    it("answers from memory for sixty minutes, says when the list was read, and starts no read of its own", async () => {
      serve({ body: list(notice()) });
      expect(await readListWhenOlderThan(27 * MINUTE)).toBe("read");
      for (const minutes of [1, 29, 29]) {
        await vi.advanceTimersByTimeAsync(minutes * MINUTE);
        const { output, provenance } = await search({ keywords: "security" });
        expect([output.result, output.list_read_at, provenance.fetched_at]).toEqual(["found", "2026-12-23T12:00:00.000Z", "2026-12-23T12:00:00.000Z"]);
      }
      expect(sent).toHaveLength(1);

      // Read again from another place while a list is there: callers get the old one until the new one is in.
      const answer = serveSlowly();
      const again = readListWhenOlderThan(27 * MINUTE);
      expect((await search({ keywords: "security" })).output.list_read_at).toBe("2026-12-23T12:00:00.000Z");
      answer[0](list(notice()));
      expect(await again).toBe("read");
      expect((await search({ keywords: "security" })).output.list_read_at).toBe("2026-12-23T12:59:00.000Z");
      expect(await readListWhenOlderThan(27 * MINUTE)).toBe("recent");
      expect(sent).toHaveLength(2);
    });

    it("compares closing times when it answers, not when it read the list", async () => {
      serve({ body: list(notice({ deadlineDate: "2026-12-23T12:30:00Z" })) });
      expect((await search({ keywords: "security" })).output.total_matches).toBe(1);
      await vi.advanceTimersByTimeAsync(31 * MINUTE);
      expect((await search({ keywords: "security" })).output).toMatchObject({ total_matches: 0, left_out: { deadline_passed: 1 } });
      expect(sent).toHaveLength(1);
    });

    it("[upstream-failure] never sells a list older than sixty minutes, and drops it from memory", async () => {
      serve({ body: list(notice()) });
      await search({ keywords: "security" });
      serve({ status: 500, body: {} });
      await vi.advanceTimersByTimeAsync(30 * MINUTE);
      await expect(readListWhenOlderThan(27 * MINUTE)).rejects.toMatchObject({ code: "HTTP 500" });
      await vi.advanceTimersByTimeAsync(30 * MINUTE - 1);
      expect((await search({ keywords: "security" })).output.result).toBe("found");
      expect(holdsListForTests()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(holdsListForTests()).toBe(false);
      const err = await settle(search({ keywords: "security" }));
      expect(err).toMatchObject({ code: "HTTP 500" });
      expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider" });
    });

    /** As a customer's call runs: the real executor inside the real retry. */
    const asCustomer = () =>
      settle(executeWithTransientRetry(getExecutor("uk-tender-search")!, { keywords: "security" }, { slug: "uk-tender-search", capabilityType: "stable_api" }));

    it("[upstream-failure] four callers whose wait runs out are unbilled and never counted against the tool", async () => {
      const answer = serveSlowly();
      const started = Date.now();
      const took: number[] = [];
      const calls = Promise.all(Array.from({ length: 4 }, () => asCustomer().then((r) => { took.push(Date.now() - started); return r as Error; })));
      await vi.advanceTimersByTimeAsync(20_000);
      const errors = await calls;
      expect(took).toEqual([13_000, 13_000, 13_000, 13_000]);
      for (const err of errors) {
        expect(err).toMatchObject({ code: "list_being_read", retryable: false });
        expect(err.message).toContain("Try again in 10 seconds.");
        expect(outcomeFromError(err)).toMatchObject({ billable: false });
        expect(shouldCountAgainstCapability(err)).toBe(false);
      }
      answer[0](list(notice()));
      await vi.advanceTimersByTimeAsync(0);
      const { output } = (await asCustomer()) as { output: Out };
      expect([output.result, output.list_read_at, sent.length]).toEqual(["found", "2026-12-23T12:00:00.000Z", 1]);
    });

    it("[upstream-failure] a read that fails counts once, however many callers joined it", async () => {
      vi.stubGlobal("fetch", async () => {
        sent.push({ url: "", criteria: {}, size: 0, init: {} });
        await new Promise((done) => setTimeout(done, 6_000));
        return new Response("{}", { status: 500 });
      });
      const calls = Promise.all(Array.from({ length: 4 }, asCustomer));
      await vi.advanceTimersByTimeAsync(20_000);
      const errors = (await calls) as Error[];
      expect(errors.map((e) => shouldCountAgainstCapability(e)).filter(Boolean)).toHaveLength(1);
      expect(errors.map((e) => (e as { code?: string }).code).sort()).toEqual(["HTTP 500", "source_resting", "source_resting", "source_resting"]);
      for (const err of errors) expect(outcomeFromError(err)).toMatchObject({ billable: false });
      expect(sent).toHaveLength(1);
    });

    it("[upstream-failure] a read that fails after its callers left is counted by the next caller, once", async () => {
      const answer = serveSlowly();
      const early = asCustomer();
      await vi.advanceTimersByTimeAsync(13_000);
      expect(shouldCountAgainstCapability(await early)).toBe(false);
      answer[0]({ hitCount: 0 });
      await vi.advanceTimersByTimeAsync(0);
      const next = [await asCustomer(), await asCustomer()] as Error[];
      expect(next.map((e) => [(e as { code?: string }).code, shouldCountAgainstCapability(e)])).toEqual([["unexpected_reply", true], ["source_resting", false]]);
    });

    it("[upstream-failure] a caller whose wait runs out during a new read is not given the failure of the last one", async () => {
      serve({ status: 500, body: {} });
      await expect(readListWhenOlderThan(0)).rejects.toMatchObject({ code: "HTTP 500" });
      await vi.advanceTimersByTimeAsync(MINUTE);
      serveSlowly();
      const caller = asCustomer();
      await vi.advanceTimersByTimeAsync(13_000);
      expect(await caller).toMatchObject({ code: "list_being_read" });
      expect(shouldCountAgainstCapability(await caller)).toBe(false);
    });

    it("reads again for a list of exactly sixty minutes, also when the timer is late", async () => {
      serve({ body: list(notice()) });
      await search({ keywords: "security" });
      vi.setSystemTime(Date.now() + 60 * MINUTE);
      expect((await search({ keywords: "security" })).output.list_read_at).toBe("2026-12-23T13:00:00.000Z");
    });

    it("[upstream-failure] asks a failing source once per call and once a minute", async () => {
      serve({ status: 500, body: {} });
      expect(await asCustomer()).toMatchObject({ code: "HTTP 500" });
      expect(sent).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(59_000);
      const held = (await asCustomer()) as Error;
      expect(held).toMatchObject({ code: "source_resting" });
      expect(held.message).toContain("Try again in 1 seconds.");
      expect(sent).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await asCustomer()).toMatchObject({ code: "HTTP 500" });
      expect(sent).toHaveLength(2);
    });

    it("[upstream-failure] gives up on a source that never answers, so that a later call can read", async () => {
      const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const stop = new AbortController();
        setTimeout(() => stop.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")), ms);
        return stop.signal;
      });
      try {
        vi.stubGlobal("fetch", (_url: string, init: RequestInit) => new Promise((_, fail) => init.signal!.addEventListener("abort", () => fail(init.signal!.reason))));
        const first = asCustomer();
        await vi.advanceTimersByTimeAsync(45_000);
        expect(await first).toMatchObject({ code: "list_being_read" });
        expect(await asCustomer()).toMatchObject({ code: "timeout" });
        serve({ body: list(notice()) });
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(((await asCustomer()) as { output: Out }).output.result).toBe("found");
      } finally {
        spy.mockRestore();
      }
    });

    it("keeps no contact details in memory", async () => {
      const text = searchableText(notice({ title: "Works, call 020 7946 0958", noticeIdentifier: "a.sample@example.com" }));
      expect(JSON.stringify(text)).not.toMatch(/7946|0958|sample@|alex@|example\.com/);
    });
  });

  it("reads text the source has escaped twice, and blanks contacts but not dates or references", () => {
    expect(plainText("St Matthew&amp;#039;s &amp; Co &#xA3;5")).toBe("St Matthew's & Co £5");
    for (const contact of ["020 7946 0958", "020.7946.0958", "+33 1 23 45 67 89", "(01632) 960123", "07700 900123", "+44 (0)20 7946 0958", "+44 7700 900123", "+44(0)1632960123", "0044 7700 900123", "7700900123", "a.b@c.gov.uk", "a.b [at] c.gov.uk", "a.b(at)c.org"]) {
      expect(withoutContacts(`Call ${contact} today`)).toBe("Call [contact removed] today");
    }
    for (const title of ["OJEU 2019/S 061-140763", "DPS000091 - 11.03.2024 - 11.00am", "Closes 24/11/2024 @ 10:00", "Closes @ 10.00am", "Care @ Home", "BIP916280981"]) {
      expect(withoutContacts(title)).toBe(title);
    }
  });

  it("lets other work through while it reads and searches a long list", async () => {
    const LONG = Array.from({ length: 900 }, (_, i) => notice({ id: `long-${i}`, noticeIdentifier: `long-${i}`, title: `Works ${i}`, valueLow: 5000, description: `${i} lift repairs for schools and offices, stage ${i % 7}. `.repeat(60) }));
    serve({ body: reply(LONG) });
    const turnsDuring = async (work: () => Promise<unknown>) => {
      let turns = 0;
      let done = false;
      const count = () => { if (!done) { turns++; setImmediate(count); } };
      count();
      await work();
      done = true;
      return turns;
    };
    // Without the pauses each is 1 or 2.
    expect(await turnsDuring(() => readListWhenOlderThan(0))).toBeGreaterThan(5);
    expect(await turnsDuring(() => search({ keywords: "roof wall floor door window ceiling stair gutter", match: "any_word" }))).toBeGreaterThan(2);
  });

  it("holds the thread for one slice at a time in all, however many searches run at once", async () => {
    serve({ body: list() });
    await readListWhenOlderThan(0);
    // A clock that ticks once each time it is read, so that the slices do not depend on the machine.
    let ticks = Math.ceil(performance.now()) + 1000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => ++ticks);
    try {
      let longest = 0;
      let last = ticks;
      let turns = 0;
      let done = false;
      const watch = () => {
        // Not the first turns, in which every search starts.
        if (turns > 1) longest = Math.max(longest, ticks - last);
        last = ticks;
        turns++;
        if (!done) setImmediate(watch);
      };
      watch();
      const found = await Promise.all(Array.from({ length: 20 }, () => search({ keywords: "filler", limit: 1 })));
      done = true;
      expect(found.map((f) => f.output.total_matches)).toEqual(Array(20).fill(MIN_NOTICES / 3));
      // One slice of 20 between two turns. If all who wait were woken together it would be 40, and with a slice for each search 400.
      expect(longest).toBeLessThan(30);
      expect(turns).toBeGreaterThan((20 * MIN_NOTICES) / 30);
    } finally {
      clock.mockRestore();
    }
  });

  it("cleans long repeated text quickly", () => {
    for (const piece of ["a", "a.", "1 ", "+", "(", "0 ", "0", "call ", "0. ", "€ ", "currency ", "a@", "\u0660", "a . ", "2026/", "call a ", "call a on ", "t: ", "t: 0 ", "Smith0"]) {
      const long = piece.repeat(100_000 / piece.length);
      const started = performance.now();
      searchableText({ title: long, description: long });
      otherCurrency(long.slice(0, 20_000));
      expect(performance.now() - started).toBeLessThan(5_000);
    }
  });

  it("gives no reference when a buyer typed a phone number there", async () => {
    serve({ body: list(notice({ noticeIdentifier: "Call 020 7946 0958" }), notice({ noticeIdentifier: "2019/S 061-140763" })) });
    expect(ids((await run({ keywords: "security" })).output)).toEqual([null, "2019/S 061-140763"]);
  });

  it("shows UK regions first when a notice lists every country", async () => {
    const countries = Array.from({ length: 200 }, (_, i) => `Country ${i}`);
    serve({ body: list(notice({ regionText: [...countries, "Scotland", "Wales", "Wales"].join(",") })) });
    const [n] = (await run({ keywords: "security", region: "Wales" })).output.notices;
    expect(n.regions.slice(0, 2)).toEqual(["Scotland", "Wales"]);
    expect([n.regions.length, n.regions_total]).toEqual([15, 202]);
  });
});
