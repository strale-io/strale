/**
 * uk-tender-search against Contracts Finder replies (no network). FRAMEWORK is
 * a real notice read on 2026-12-23, except its description. Everything else is
 * invented in the source's shape. The people and contact details stand in for
 * what buyers write in a description, to prove that none of it is returned.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./uk-tender-search.js";
import { getExecutor } from "./index.js";
import {
  ATTRIBUTION,
  COVERAGE_NOTE,
  MAX_HITS,
  askSource,
  matchNotice,
  otherCurrency,
  plainText,
  readTerms,
  resetCooldownForTests,
  sameWord,
  searchableText,
  withoutContacts,
} from "./uk-tender-search.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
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

const list = (...items: Out[]) => ({ hitCount: items.length, noticeList: items.map((item) => ({ score: 1, item })), maxHits: 1000 });
const sent: { url: string; criteria: Out; size: number; init: RequestInit }[] = [];

function serve(reply: { status?: number; body?: unknown; text?: string } | Error) {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { searchCriteria, size } = JSON.parse(String(init.body));
    sent.push({ url, criteria: searchCriteria, size, init });
    if (reply instanceof Error) throw reply;
    return new Response(reply.text ?? JSON.stringify(reply.body), { status: reply.status ?? 200 });
  });
}

const run = async (input: Record<string, unknown>) =>
  (await getExecutor("uk-tender-search")!(input)) as { output: Out; provenance: Out };
const failure = (input: Record<string, unknown>) => run(input).then(() => null, (e: unknown) => e);
const ids = (o: Out) => o.notices.map((n: Out) => n.reference);

beforeEach(() => {
  resetCooldownForTests();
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
    expect(sent[0].criteria).toEqual({ statuses: ["Open"], types: ALL_TYPES, keyword: '"cyber security"' });
    expect(sent[0].size).toBe(MAX_HITS);
    expect(output).toMatchObject({
      result: "found",
      summary: '2 open tenders on Contracts Finder for the phrase "cyber security".',
      total_matches: 2,
      matches_by_type: { tender: 2, early_engagement: 0, future_opportunity: 0 },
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
      matched_words: [{ word: "cyber security", found_as: ["cyber security"], found_in: ["title", "description"] }],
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
    expect(provenance.source).toBe("contractsfinder.service.gov.uk");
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

  it("keeps only notices with every word, because the source answers with either", async () => {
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
      { word: "cleaning", found_as: ["cleaning"], found_in: ["title"] },
      { word: "schools", found_as: ["schools"], found_in: ["description"] },
    ]);
    expect(sent[0].criteria.keyword).toBe("cleaning schools");
    expect(ids((await run({ keywords: "school cleaning", match: "any_word" })).output)).toEqual(["both", "split", "one"]);
  });

  it("puts notices with the CPV code or a narrower one before wider ones", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "wider", cpvCodes: "90000000", publishedDate: "2026-12-01T00:00:00Z" }),
        notice({ noticeIdentifier: "narrower", cpvCodes: "90911200" }),
      ),
    });
    const { output } = await run({ cpv_code: "90910000-9" });
    expect(sent[0].criteria).toEqual({ statuses: ["Open"], types: ALL_TYPES, cpvCodes: ["90910000"] });
    expect(output.notices.map((n: Out) => [n.reference, n.cpv_match])).toEqual([
      ["narrower", "code_or_narrower"],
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
        notice({ noticeIdentifier: "no region", regionText: "" }),
        notice({ noticeIdentifier: "no deadline", valueLow: 70000, deadlineDate: null }),
      ),
    });
    const { output } = await run({ keywords: "security", region: "wales", min_value_gbp: 60000, max_value_gbp: 100000, deadline_to: "2029-05-31" });
    expect(ids(output)).toEqual(["fits", "anywhere"]);
    expect(output.left_out).toEqual({ value_not_stated: 1, region_not_stated: 1, deadline_not_stated: 1, deadline_passed: 0 });
    expect(output.summary).toContain("3 more left out");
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
    expect(sent[1].criteria.types).toEqual(ALL_TYPES);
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
    expect(output.summary).toBe(
      "No open tender on Contracts Finder for all of: security. " +
        "The same search also matches 2 open early engagement notices; set notice_type to see them.",
    );
    const any = (await run({ keywords: "security", notice_type: "any" })).output;
    expect(any.summary).toBe("3 open notices of all types on Contracts Finder for all of: security.");
  });

  it("finds a notice by its reference, which the source searches as well", async () => {
    serve({ body: list(FRAMEWORK) });
    const { output } = await run({ keywords: "RM3764" });
    expect(sent[0].criteria.keyword).toBe("rm3764");
    expect(output.result).toBe("found");
    expect(output.notices[0].matched_words).toEqual([{ word: "rm3764", found_as: ["rm3764"], found_in: ["reference"] }]);

    // Nine digits in a reference are not a phone number; a phone number there is.
    serve({ body: list(notice()) });
    expect(ids((await run({ keywords: "BIP916280981" })).output)).toEqual(["BIP916280981"]);
    serve({ body: list(notice({ noticeIdentifier: "Call 01632 960123" })) });
    expect((await run({ keywords: "960123" })).output.result).toBe("not_found");
  });

  describe("one plain word: the source's list stands", () => {
    it.each([
      ["bus", "Minibuses and buses"],
      ["buses", "A bus to school"],
      ["woman", "Services for women"],
    ])("%s keeps a notice that says '%s', and does not claim to have found the word", async (keywords, title) => {
      serve({ body: list(notice({ title, description: PLAIN })) });
      const { output } = await run({ keywords });
      expect(output.total_matches).toBe(1);
      expect(output.notices[0].matched_words).toEqual([]);
    });

    it("shows the other word when the stemmer joins two", async () => {
      serve({ body: list(notice({ title: "Enforcement officers", description: PLAIN })) });
      const { output } = await run({ keywords: "office" });
      expect(output.notices[0].matched_words).toEqual([{ word: "office", found_as: ["officers"], found_in: ["title"] }]);
    });

    it("decides the plain word beside IT, which is still matched here", async () => {
      serve({
        body: list(
          notice({ noticeIdentifier: "both", title: "IT for buses", description: PLAIN }),
          notice({ noticeIdentifier: "neither", title: "Buses", description: "It must run" }),
        ),
      });
      const { output } = await run({ keywords: "IT bus" });
      expect(ids(output)).toEqual(["both"]);
      expect(output.notices[0].matched_words.map((m: Out) => m.word)).toEqual(["IT"]);
    });

    it("[upstream-failure] fails unbilled when the source ignores the word and returns everything", async () => {
      serve({ body: list(...Array.from({ length: 30 }, () => notice())) });
      expect(await failure({ keywords: "plumbing" })).toMatchObject({ code: "unexpected_reply" });
    });
  });

  describe("joined parts are looked for side by side", () => {
    const text = (title: string) => ({ title, description: PLAIN });
    it.each([
      ["R&D", "R&D tax advice", "Road repairs, section D", null],
      ["R & D", "Research (R & D)", "D and R", null],
      ["M&E", "M&E works", "E and M", null],
      ["e-learning", "E-learning platform", "Learning about e numbers", "learning"],
      ["e-learning", "e learning", "Learning", "learning"],
      ["24/7", "A 24/7 helpdesk", "7 days, 24 vans", "24"],
      ["i.t.", "IT helpdesk", "Is it open", null],
      ["I.t.", "i.t. helpdesk", "Is it open", null],
      ["in-house", "In-house catering", "A house in town", "house"],
    ])("%s finds '%s', not '%s'", async (keywords, yes, no, keyword) => {
      serve({ body: list(notice({ noticeIdentifier: "yes", ...text(yes) }), notice({ noticeIdentifier: "no", ...text(no) })) });
      const { output } = await run({ keywords });
      expect(ids(output)).toEqual(["yes"]);
      expect(sent[0].criteria.keyword ?? null).toBe(keyword);
    });

    it("never sends a single letter", () => {
      for (const keywords of ["R&D tax", "M&E", "vitamin C", "Women's health", "e-learning a/v", "plan B 7"]) {
        for (const match of ["all_words", "any_word", "exact_phrase"] as const) {
          const terms = readTerms(keywords);
          const q = match === "exact_phrase" ? [{ text: keywords, parts: terms.flatMap((t) => t.parts) }] : terms;
          expect(askSource({ terms: q, match }).keyword ?? "").not.toMatch(/(^|[ "])\S([ "]|$)/);
        }
      }
    });

    it("reads a slash between longer words as two words", () => {
      expect(readTerms("cleaning/maintenance").map((t) => t.text)).toEqual(["cleaning", "maintenance"]);
      expect(readTerms("2019/S 061-140763").map((t) => t.parts)).toEqual([["2019", "s"], ["061", "140763"]]);
    });
  });

  it("says so when the list is cut by limit", async () => {
    serve({ body: list(FRAMEWORK, notice()) });
    const cut = (await run({ keywords: "security", limit: 1 })).output;
    expect(cut).toMatchObject({ total_matches: 2, returned: 1, truncated: true });
    expect(cut.summary).toContain("raise limit");
  });

  it("[bad-input] refuses, unbilled, when the source has too many notices to check", async () => {
    serve({ body: list(...Array.from({ length: MAX_HITS }, () => notice())) });
    for (const [input, message] of [[{ keywords: "IT" }, /'keywords' must be narrower.*cpv_code/], [{ cpv_code: "72000000" }, /'cpv_code' must be narrower/]] as const) {
      const err = await failure(input);
      expect((err as Error).message).toMatch(message);
      expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
    }
  });

  describe("IT, which the source drops as the word 'it'", () => {
    const bothWords = notice({ noticeIdentifier: "both", title: "IT systems support", description: PLAIN });
    const catering = notice({ noticeIdentifier: "catering", title: "Catering service", description: "It must use our booking systems" });
    const dotted = notice({ noticeIdentifier: "dotted", title: "I.T. equipment", description: PLAIN });
    const served = () => serve({ body: list(bothWords, catering, dotted) });
    /** What the source returns for "systems". */
    const servedSystems = () => serve({ body: list(bothWords, catering) });

    it.each(["IT systems", "it systems", "It systems", "I.T. systems", "i.t. systems"])("%s finds only notices that say IT and systems", async (keywords) => {
      servedSystems();
      const { output } = await run({ keywords });
      expect(ids(output)).toEqual(["both"]);
      expect(output.query).toMatchObject({ keywords: "IT systems", ignored_words: [] });
      expect(output.summary).toContain("all of: IT systems");
      expect(output.summary).toContain("IT is read as information technology");
      expect(sent[0].criteria.keyword).toBe("systems");
    });

    it.each(["IT", "it"])("%s alone checks every open notice instead of sending a word the source ignores", async (keywords) => {
      served();
      expect(ids((await run({ keywords })).output)).toEqual(["both", "dotted"]);
      expect(sent[0].criteria).toEqual({ statuses: ["Open"], types: ALL_TYPES });
    });

    it("is not a tender number that starts with IT", async () => {
      serve({ body: list(notice({ noticeIdentifier: "IT-379-1798", title: "Catering", description: PLAIN })) });
      expect((await run({ keywords: "IT" })).output.result).toBe("not_found");
      expect((await run({ keywords: "IT-379-1798" })).output.result).toBe("found");
    });

    it("any_word also finds a notice that says only IT", async () => {
      served();
      expect(ids((await run({ keywords: "IT catering", match: "any_word" })).output)).toEqual(["both", "catering", "dotted"]);
      expect(sent[0].criteria).not.toHaveProperty("keyword");
    });

    it("exact_phrase needs IT in its place, within one field", async () => {
      const split = notice({ noticeIdentifier: "split", title: "Managed IT", description: "Systems for schools" });
      const other = notice({ noticeIdentifier: "other form", title: "An IT system", description: PLAIN });
      serve({ body: list(bothWords, catering, split, other) });
      expect(ids((await run({ keywords: "it systems", match: "exact_phrase" })).output)).toEqual(["both"]);
      expect(sent[0].criteria.keyword).toBe("systems");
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
      expect(sent[0].criteria.keyword).toBe(`${word.toLowerCase()} services`);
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
    expect(sent[1].criteria.keyword).toBe('"supply of vehicles"');
  });

  it("reads the source's year 1 as not stated, in every date", async () => {
    const unset = "0001-01-01T00:00:00Z";
    serve({ body: list(notice({ deadlineDate: unset, start: unset, end: unset, publishedDate: unset })) });
    const [n] = (await run({ keywords: "security" })).output.notices;
    expect(n).toMatchObject({ deadline: null, contract_start: null, contract_end: null, published_date: null });
    const filtered = (await run({ keywords: "security", deadline_to: "2030-01-01" })).output;
    expect(filtered).toMatchObject({ total_matches: 0, left_out: { deadline_not_stated: 1, deadline_passed: 0 } });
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

  it("does not match an email address or phone number the source matched on", async () => {
    serve({ body: list(notice()) });
    // The source finds "example" and "7946" in the contact details of this description.
    for (const keywords of ["7946", "0958", "com"]) expect((await run({ keywords })).output.result).toBe("not_found");
    serve({ body: list(notice({ description: "Write to a.sample@mail.test or b.sample @ mail.test" })) });
    for (const match of ["all_words", "any_word", "exact_phrase"]) {
      expect((await run({ keywords: "sample", match })).output.result).toBe("not_found");
    }
  });

  it("[not-found] an empty reply is an answer that names what was not searched", async () => {
    serve({ body: { hitCount: 0, noticeList: [], maxHits: 1000 } });
    const { output } = await run({ keywords: "zzqxqv" });
    expect(output).toMatchObject({ result: "not_found", total_matches: 0, notices: [], truncated: false });
    expect(output.summary).toBe("No open tender on Contracts Finder for all of: zzqxqv.");
    expect(output.coverage_note).toContain("Find a Tender is not searched");
  });

  const failures: [string, Parameters<typeof serve>[0], string][] = [
    ["a server error", { status: 500, body: {} }, "HTTP 500"],
    ["a timeout", Object.assign(new Error("timed out"), { name: "TimeoutError" }), "timeout"],
    ["a page that is not JSON", { text: "<html>Sorry, there is a problem</html>" }, "unexpected_reply"],
    ["a null reply", { text: "null" }, "unexpected_reply"],
    ["a reply without a list", { body: { hitCount: 0 } }, "unexpected_reply"],
    ["a count without its notices", { body: { hitCount: 7, noticeList: [] } }, "unexpected_reply"],
    ["notices in another shape", { body: list({ name: "x" }) }, "unexpected_reply"],
    ["notices that all have another status", { body: list(notice({ noticeStatus: "Live" }), notice({ noticeStatus: "Live" })) }, "unexpected_reply"],
    ["notices that all have an unknown type", { body: list(notice({ noticeType: "Tender" })) }, "unexpected_reply"],
    ["notices that all lack a description", { body: list(notice({ description: undefined }), notice({ description: "" })) }, "unexpected_reply"],
  ];
  it.each(failures)("[upstream-failure] %s fails unbilled and never reads as no tenders", async (_name, reply, code) => {
    serve(reply);
    const err = await failure({ keywords: "security" });
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as UpstreamUnavailableError).code).toBe(code);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider" });
  });

  it("[upstream-failure] a rate-limit refusal holds calls for the five minutes the source asks for", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    serve({ status: 403, body: {} });
    const first = await failure({ keywords: "security" });
    expect(first).toMatchObject({ code: "rate_limited", retryable: false });
    // The breaker reads a 403 in the message as a login failure.
    expect((first as Error).message).not.toMatch(/40[13]/);
    expect(outcomeFromError(first)).toMatchObject({ billable: false, counts_against_capability: true });

    serve({ body: list(notice()) });
    const held = await failure({ keywords: "security" });
    expect(held).toMatchObject({ code: "rate_budget_spent", ownBudget: true });
    expect(outcomeFromError(held)).toMatchObject({ billable: false, counts_against_capability: false });
    vi.setSystemTime(Date.now() + 299_000);
    await expect(run({ keywords: "security" })).rejects.toThrow(/not sent/);
    expect(sent).toHaveLength(1);

    vi.setSystemTime(Date.now() + 2_000);
    expect((await run({ keywords: "security" })).output.result).toBe("found");
  });

  const bad: [string, Record<string, unknown>, RegExp][] = [
    ["nothing to search for", {}, /Provide 'keywords'/],
    ["only common words", { keywords: "the for of" }, /more than common words/],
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

  it("keeps search syntax out of the query", async () => {
    serve({ body: list(notice()) });
    await run({ keywords: 'cyber" title:* -security', match: "exact_phrase" });
    expect(sent[0].criteria.keyword).toBe('"cyber title security"');
  });

  describe("several words match by the standard English stemmer", () => {
    // Every pair of the review, as Porter2 has them. The answer shows the form it found.
    const joined = `tax/taxes box/boxes ev/evs model/modelling travel/travelling control/controlled electrical/electricity
      electric/electrics care/caring office/officer tree/trees church/churches glass/glasses pie/pies tie/ties die/dies
      wellbeing/wellbeing kerb/kerbing bid/bidding bed/bedding fit/fitting tyre/tyres fire/fires fire/firing bin/bins gym/gyms
      key/keys ski/skis hire/hiring wall/walling cable/cabling taxi/taxis av/avs dry/drying fly/flies`.split(/\s+/);
    // Not joined, so a search for one with a second word misses the other. The limitations say so.
    const apart = "bus/buses gas/gases lens/lenses analysis/analyses woman/women gp/gps server/serving flower/flow cleaning/cleaner".split(" ");
    const both = (a: string, b: string) => {
      const q = { terms: readTerms(`school ${a}`), match: "all_words" as const };
      return matchNotice(notice({ title: `School ${b}`, description: PLAIN }), q, askSource(q).decided) !== null;
    };

    it.each(joined.map((p) => p.split("/")))("%s and %s find each other", (a, b) => {
      expect([sameWord(a, b), sameWord(b, a), both(a, b), both(b, a)]).toEqual([true, true, true, true]);
    });
    it.each(apart.map((p) => p.split("/")))("%s and %s do not", (a, b) => {
      expect([sameWord(a, b), sameWord(b, a), both(a, b), both(b, a)]).toEqual([false, false, false, false]);
    });
    it("matches each word exactly, in any case, and an accent however it is written", () => {
      expect([both("bus", "BUS"), both("caf\u00e9", "cafe\u0301"), both("cafe\u0301", "caf\u00e9")]).toEqual([true, true, true]);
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

  it("cleans long repeated text quickly", () => {
    for (const piece of ["a", "a.", "1 ", "+", "(", "0 ", "€ ", "currency ", "a@"]) {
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
