/**
 * company-open-jobs with every request answered by this file: the three
 * job-board systems in the shape they really send, for companies that do not
 * exist, and the companies' own websites. The pages go through the real
 * safeFetch, robots.txt reader and challenge check; only the private-address
 * guard is replaced, because it would look the names up.
 *
 * The last block replays an answer Greenhouse really gave.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/url-validator.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/url-validator.js")>();
  return {
    ...real,
    validateUrl: async (url: string) => {
      if (new URL(url).hostname === "private.example.com") throw new real.UrlValidationError("This URL resolves to a restricted address.");
    },
  };
});

import { CapabilityRefusalError, isCapabilityRefusal } from "../lib/capability-refusal.js";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { __resetRobotsCacheForTests } from "../lib/robots-txt.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { judgeKnownAnswer, loadManifest } from "../test-helpers/known-answer-contract.js";
import { createReplayFetch, type UpstreamRecording } from "../test-helpers/upstream-replay.js";
import { plainName } from "./company-open-jobs.js";
import { getDirectExecutor } from "./index.js";
import { executeWithTransientRetry } from "../lib/retry.js";
import { findBoardOnSite } from "./lib/careers-page.js";
import { boardsInSource, mentionsIn, parseBoardAddress } from "./lib/job-boards.js";
import { resolveCountryAlpha2 } from "./lib/iso-3166.js";
import { countriesIn } from "./lib/job-places.js";
import { US_STATES } from "./lib/us-states.js";

interface OutJob { title: string; team: string | null; sub_team: string | null; locations: string[]; countries: string[]; workplace: string; employment_type: string | null; salary: { min: number | null; max: number | null; currency: string | null; period: string | null } | null; published_at: string | null; updated_at: string | null; url: string }
interface Out {
  [key: string]: unknown;
  company: string | null; board: { system: string; url: string; found_by: string; found_on: string | null }; summary: string;
  open_jobs: number; open_applications: number; matching_jobs: number; jobs_returned: number; truncated: boolean; country_unknown_count: number;
  team_count: number; by_team: Array<{ team: string | null; jobs: number }>; location_count: number; by_location: Array<{ location: string | null; jobs: number }>;
  by_country: Array<{ country_code: string | null; jobs: number }>; by_workplace: Record<string, number>; jobs: OutJob[]; notes: string[];
}

const GREENHOUSE = (token: string) => `https://boards-api.greenhouse.io/v1/boards/${token}/departments`;
const ASHBY = (token: string) => `https://api.ashbyhq.com/posting-api/job-board/${token}?includeCompensation=true`;
const RECRUITEE = (token: string) => `https://${token}.recruitee.com/api/offers/`;

type Answer = () => Response | Promise<Response>;
let answers: Map<string, Answer>;
let asked: string[];

const json = (body: unknown, status = 200): Answer => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const html = (body: string, status = 200): Answer => () => new Response(`<html><body>${body}</body></html>`, { status, headers: { "content-type": "text/html" } });
const redirect = (location: string): Answer => () => new Response(null, { status: 302, headers: { location } });
const on = (url: string, answer: Answer) => answers.set(url, answer);
const pagesAsked = () => asked.filter((url) => !/robots\.txt$|greenhouse\.io|ashbyhq\.com|recruitee\.com/.test(url));
const boardsAsked = () => asked.filter((url) => /greenhouse\.io|ashbyhq\.com|recruitee\.com/.test(url));

const execute = (input: Record<string, unknown>) => getDirectExecutor("company-open-jobs")!(input);
const run = async (input: Record<string, unknown>) => (await execute(input)).output as Out;
const failure = async (input: Record<string, unknown>) => execute(input).then(() => { throw new Error("it answered"); }, (err: Error) => err);

let nextId = 1;
const ghJob = (title: string, place: string, more: Record<string, unknown> = {}) => {
  const id = nextId++;
  return { id, title, location: { name: place }, company_name: "Example Robotics", absolute_url: `https://boards.greenhouse.io/examplerobotics/jobs/${id}`, first_published: "2026-12-20T09:00:00-05:00", updated_at: "2026-12-21T09:00:00-05:00", requisition_id: "R1", ...more };
};
const ghBoard = (teams: Record<string, unknown[]>) => ({ departments: Object.entries(teams).map(([name, jobs], i) => ({ id: name === "No Department" ? 0 : i + 1, name, parent_id: null, child_ids: [], jobs })) });
const ashbyJob = (title: string, more: Record<string, unknown> = {}) => ({
  id: String(nextId++), title, department: "Engineering", team: "Platform", employmentType: "FullTime", location: "London", secondaryLocations: [], isListed: true, isRemote: false, workplaceType: "Hybrid",
  address: { postalAddress: { addressCountry: "United Kingdom", addressLocality: "London" } }, publishedAt: "2026-12-19T10:00:00.000+00:00",
  jobUrl: "https://jobs.ashbyhq.com/example-robotics/1", applyUrl: "https://jobs.ashbyhq.com/example-robotics/1/application",
  descriptionPlain: "Example Robotics builds small robots.", descriptionHtml: "<p>Example Robotics builds small robots.</p>", ...more,
});
const offer = (title: string, more: Record<string, unknown> = {}) => ({
  id: nextId++, title, department: "Sales", company_name: "Example Robotics", careers_url: "https://examplerobotics.recruitee.com/o/one", city: "Utrecht", country: "Netherlands", country_code: "NL", locations: [],
  remote: false, hybrid: false, on_site: true, employment_type_code: "parttime_permanent", salary: { min: "3000", max: "4200", period: "month", currency: "EUR" },
  published_at: "2026-12-21 19:12:04 UTC", updated_at: "2026-12-22 08:00:00 UTC", mailbox_email: "job.x1@examplerobotics.recruitee.com", description: "<p>Long text</p>", requirements: "<p>More text</p>", ...more,
});

beforeEach(() => {
  answers = new Map(); asked = [];
  __resetRobotsCacheForTests();
  vi.stubGlobal("fetch", async (target: string | URL | Request) => {
    const url = String(target instanceof URL ? target.href : typeof target === "string" ? target : target.url);
    asked.push(url);
    return (answers.get(url) ?? html("not here", 404))();
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("[success] reading a board", () => {
  it("returns each job's facts and the totals from Greenhouse in one request", async () => {
    on(GREENHOUSE("examplerobotics"), json(ghBoard({
      Engineering: [ghJob("Robot Engineer", "San Francisco, CA • London, England"), ghJob("Controls Engineer", "Remote - US", { first_published: "2026-12-28T09:00:00Z" })],
      "No Department": [ghJob("Office Manager", "Somewhere Nice")],
    })));
    const result = await execute({ company: "https://boards.greenhouse.io/examplerobotics/jobs/12" });
    const out = result.output as Out;
    expect(boardsAsked()).toEqual([GREENHOUSE("examplerobotics")]);
    expect(out).toMatchObject({
      company: "Example Robotics", open_jobs: 3, matching_jobs: 3, jobs_returned: 3, truncated: false, country_unknown_count: 1, newest_published_at: "2026-12-28T09:00:00.000Z",
      board: { system: "Greenhouse", url: "https://boards.greenhouse.io/examplerobotics", found_by: "address_given", found_on: null },
      summary: "Example Robotics lists 3 open jobs on its Greenhouse job board. Largest teams: Engineering (2).",
      team_count: 1, by_team: [{ team: "Engineering", jobs: 2 }, { team: null, jobs: 1 }],
      by_country: [{ country_code: "US", jobs: 2 }, { country_code: "GB", jobs: 1 }, { country_code: null, jobs: 1 }],
      by_workplace: { remote: 1, hybrid: 0, on_site: 0, not_stated: 2 },
    });
    expect(out.jobs.map((j) => j.title)).toEqual(["Controls Engineer", "Robot Engineer", "Office Manager"]);
    expect(out.jobs[1]).toEqual({
      title: "Robot Engineer", team: "Engineering", sub_team: null, locations: ["San Francisco, CA", "London, England"], countries: ["GB", "US"], workplace: "not_stated",
      employment_type: null, salary: null, published_at: "2026-12-20T14:00:00.000Z", updated_at: "2026-12-21T14:00:00.000Z", url: expect.stringContaining("https://boards.greenhouse.io/examplerobotics/jobs/"),
    });
    expect(result.provenance).toMatchObject({ source_url: "https://boards.greenhouse.io/examplerobotics", acquisition_method: "vendor_api", upstream_vendor: "Greenhouse" });
  });

  it("counts a job listed under two departments once", async () => {
    const twice = ghJob("Robot Engineer", "Berlin");
    on(GREENHOUSE("examplerobotics"), json(ghBoard({ Engineering: [twice], Research: [twice] })));
    expect((await run({ company: "boards.greenhouse.io/examplerobotics" })).open_jobs).toBe(1);
  });

  it("reads Ashby: type, workplace, salary the company shows, all places; leaves unlisted jobs out", async () => {
    const pay = (min: number, max: number, currencyCode = "GBP") => ({ compensationType: "Salary", interval: "1 YEAR", currencyCode, minValue: min, maxValue: max });
    on(ASHBY("example-robotics"), json({ apiVersion: "1", jobs: [
      ashbyJob("Firmware Engineer", {
        shouldDisplayCompensationOnJobPostings: true, compensation: { summaryComponents: [pay(70000, 90000), pay(80000, 110000), { compensationType: "EquityPercentage", interval: "NONE", currencyCode: null, minValue: 1, maxValue: 2 }] },
        secondaryLocations: [{ location: "Munich", address: { postalAddress: { addressCountry: "Germany" } } }],
      }),
      ashbyJob("Hidden Pay", { shouldDisplayCompensationOnJobPostings: false, compensation: { summaryComponents: [pay(1, 2)] }, employmentType: "Intern", workplaceType: null, isRemote: true }),
      ashbyJob("Two Currencies", { shouldDisplayCompensationOnJobPostings: true, compensation: { summaryComponents: [pay(1000, 2000), pay(1000, 2000, "USD")] } }),
      ashbyJob("By direct link only", { isListed: false }),
    ] }));
    const out = await run({ company: "https://jobs.ashbyhq.com/example-robotics" });
    expect(out.open_jobs).toBe(3);
    expect(out.company).toBeNull();
    const byTitle = Object.fromEntries(out.jobs.map((j) => [j.title, j]));
    expect(byTitle["Firmware Engineer"]).toMatchObject({ team: "Engineering", sub_team: "Platform", employment_type: "full_time", workplace: "hybrid", salary: { min: 70000, max: 110000, currency: "GBP", period: "year" }, countries: ["DE", "GB"], updated_at: null });
    expect(byTitle["Hidden Pay"]).toMatchObject({ salary: null, employment_type: "internship", workplace: "remote" });
    expect(byTitle["Two Currencies"]!.salary).toBeNull();
  });

  it("reads Recruitee, and passes on no advert text, mailbox, email or phone number", async () => {
    on(RECRUITEE("examplerobotics"), json({ offers: [offer("Account Manager"), offer("Call Anna +31 20 123 4567 or anna@example.com", { remote: true, on_site: false, salary: { min: null, max: null }, employment_type_code: "fulltime_fixed_term" })] }));
    const result = await execute({ company: "examplerobotics.recruitee.com" });
    const out = result.output as Out;
    expect(out.jobs.find((j) => j.title === "Account Manager")).toMatchObject({ team: "Sales", locations: ["Utrecht, Netherlands"], countries: ["NL"], workplace: "on_site", employment_type: "part_time", salary: { min: 3000, max: 4200, currency: "EUR", period: "month" }, published_at: "2026-12-21T19:12:04.000Z" });
    expect(out.jobs.find((j) => j.title.startsWith("Call"))).toMatchObject({ title: "Call Anna [contact removed] or [contact removed]", workplace: "remote", employment_type: "temporary", salary: null });
    expect(JSON.stringify(result)).not.toMatch(/mailbox|job\.x1|anna@|123 4567|Long text|More text/);
  });

  it.each([
    ["Planner (bel Anna 020-123 4567)", "https://examplerobotics.recruitee.com/o/planner-bel-anna-020-123-4567", "https://examplerobotics.recruitee.com"],
    ["Planner", "https://jobs.example.com/o/planner-bel-anna-020-123-4567", "https://jobs.example.com"],
    ["Planner, anna@example.com", "https://examplerobotics.recruitee.com/o/planner-anna-example-com", "https://examplerobotics.recruitee.com"],
    ["Planner 2026-2027", "https://examplerobotics.recruitee.com/o/planner-2026-2027", "https://examplerobotics.recruitee.com/o/planner-2026-2027"],
  ])("gives no contact through a Recruitee link: %s", async (title, careers_url, link) => {
    on(RECRUITEE("examplerobotics"), json({ offers: [offer(title, { careers_url })] }));
    expect((await run({ company: "examplerobotics.recruitee.com" })).jobs[0]!.url).toBe(link);
  });

  it("gives no contact through a Greenhouse link to the company's own site", async () => {
    on(GREENHOUSE("examplerobotics"), json(ghBoard({ Engineering: [
      ghJob("Planner, call 020 123 45 678", "Berlin", { id: 4012345008, absolute_url: "https://example.com/jobs/planner-call-020-123-45-678" }),
      ghJob("Engineer", "Berlin", { id: 4012345009, absolute_url: "https://example.com/jobs/4012345009?gh_jid=4012345009" }),
    ] })));
    const links = (await run({ company: "https://boards.greenhouse.io/examplerobotics" })).jobs.map((j) => j.url).sort();
    expect(links).toEqual(["https://boards.greenhouse.io/examplerobotics/jobs/4012345008", "https://example.com/jobs/4012345009?gh_jid=4012345009"]);
  });

  it("filters by country, team and keyword, and keeps the company's whole total beside the matches", async () => {
    on(GREENHOUSE("examplerobotics"), json(ghBoard({
      "Product Engineering": [ghJob("Senior Robot Engineer", "Berlin, Germany"), ghJob("Robot Engineer", "Paris, France")],
      Sales: [ghJob("Engineering Recruiter", "Berlin, Germany")],
    })));
    const board = "https://boards.greenhouse.io/examplerobotics";
    const germany = await run({ company: board, country: "Germany" });
    expect(germany).toMatchObject({ open_jobs: 3, matching_jobs: 2, filters: { country: "DE", team: null, keyword: null } });
    expect(germany.summary).toBe("2 of 3 open jobs at Example Robotics match the filters on its Greenhouse job board. Largest teams: Product Engineering (1), Sales (1).");
    expect((await run({ company: board, team: "engineering", country: "de" })).jobs.map((j) => j.title)).toEqual(["Senior Robot Engineer"]);
    expect((await run({ company: board, keyword: "robot senior" })).matching_jobs).toBe(1);
    const none = await run({ company: board, keyword: "welder" });
    expect(none).toMatchObject({ open_jobs: 3, matching_jobs: 0, jobs: [], summary: "0 of 3 open jobs at Example Robotics match the filters on its Greenhouse job board." });
  });

  it("returns at most `limit` jobs and says the list was cut", async () => {
    on(GREENHOUSE("examplerobotics"), json(ghBoard({ Engineering: Array.from({ length: 60 }, (_, i) => ghJob(`Engineer ${i}`, "Berlin")) })));
    expect(await run({ company: "https://boards.greenhouse.io/examplerobotics" })).toMatchObject({ matching_jobs: 60, jobs_returned: 50, truncated: true });
    expect(await run({ company: "https://boards.greenhouse.io/examplerobotics", limit: 2 })).toMatchObject({ jobs_returned: 2, truncated: true, by_team: [{ team: "Engineering", jobs: 60 }] });
  });

  it("counts a talent pool apart from the jobs", async () => {
    on(GREENHOUSE("examplerobotics"), json(ghBoard({ Engineering: [ghJob("Robot Engineer", "Berlin"), ghJob("Join our talent community", "Berlin"), ghJob("Open Application", "Berlin")] })));
    expect(await run({ company: "https://boards.greenhouse.io/examplerobotics" })).toMatchObject({ open_jobs: 1, open_applications: 2, matching_jobs: 1 });
  });

  it.each([
    ["Talent Community Manager", true], ["Talent Pipeline Specialist", true], ["General Application Security Engineer", true], ["Open Application Developer", true],
    ["Head of Talent Community", true], ["Senior Talent Network Program Manager", true],
    ["Join our talent community", false], ["Talent Pool - Engineers", false], ["Open Application: Software Engineer", false], ["Open application for engineers", false],
    ["General Application", false], ["Initiativbewerbung", false], ["Don't see a role that fits?", false],
  ])("%s is a job: %s", async (title, job) => {
    on(GREENHOUSE("examplerobotics"), json(ghBoard({ Engineering: [ghJob(title, "Berlin"), ghJob("Robot Engineer", "Berlin")] })));
    expect(await run({ company: "https://boards.greenhouse.io/examplerobotics" })).toMatchObject({ open_jobs: job ? 2 : 1, open_applications: job ? 0 : 1 });
  });

  it.each([
    ["Werkstudent 01.09.2026-31.08.2027", "Werkstudent 01.09.2026-31.08.2027"],
    ["Trainee 2026-09 - 2027-08", "Trainee 2026-09 - 2027-08"],
    ["Trainee 09.2026 - 08.2027", "Trainee 09.2026 - 08.2027"],
    ["Intern 2026-09-01/2027-08-31, call 020 123 45 678", "Intern 2026-09-01/2027-08-31, call [contact removed]"],
    ["Driver +46 70 123 45 67", "Driver [contact removed]"],
    ["Driver 50000-60000 SEK", "Driver 50000-60000 SEK"],
    ["Driver 50 000 - 60 000 kr", "Driver 50 000 - 60 000 kr"],
    ["Intern 01.09.26-31.08.27", "Intern 01.09.26-31.08.27"],
    ["Cook 12345-678900", "Cook [contact removed]"],
    ["Cook 01.09.26.31.08", "Cook [contact removed]"],
    ["Cook, ask Anna at anna@example.com", "Cook, ask Anna at [contact removed]"],
  ])("the title %s is returned as %s", async (title, shown) => {
    on(GREENHOUSE("examplerobotics"), json(ghBoard({ Engineering: [ghJob(title, "Berlin")] })));
    expect((await run({ company: "https://boards.greenhouse.io/examplerobotics" })).jobs[0]!.title).toBe(shown);
  });

  it("answers zero jobs for a board the caller named", async () => {
    on(GREENHOUSE("examplerobotics"), json(ghBoard({ Engineering: [] })));
    expect(await run({ company: "https://boards.greenhouse.io/examplerobotics" })).toMatchObject({ open_jobs: 0, jobs: [], summary: "examplerobotics lists no open jobs on its Greenhouse job board right now." });
  });
});

describe("[success] finding the board by name", () => {
  it("asks the three systems and takes the board that names the company", async () => {
    on(GREENHOUSE("examplerobotics"), json(ghBoard({ Engineering: [ghJob("Robot Engineer", "Berlin")] })));
    const out = await run({ company: "Example Robotics, Inc." });
    expect(out.board).toMatchObject({ system: "Greenhouse", found_by: "company_name" });
    expect(out.notes.join(" ")).toContain("Two companies can share a name");
    expect(boardsAsked().sort()).toEqual([ASHBY("example-robotics"), ASHBY("examplerobotics"), GREENHOUSE("example-robotics"), GREENHOUSE("examplerobotics"), RECRUITEE("example-robotics"), RECRUITEE("examplerobotics")].sort());
  });

  it("takes an Ashby board only when its adverts name the company", async () => {
    on(ASHBY("examplerobotics"), json({ jobs: [ashbyJob("Engineer")] }));
    expect((await run({ company: "Example Robotics" })).board.system).toBe("Ashby");
    on(ASHBY("examplerobotics"), json({ jobs: [ashbyJob("Engineer", { descriptionPlain: "Examplerobotic Ltd sells cheese." })] }));
    expect((await failure({ company: "Example Robotics" })).message).toContain("its adverts do not name this company");
  });

  it("needs half of an Ashby board's adverts to name the company", async () => {
    const other = { descriptionPlain: "We sell cheese." };
    on(ASHBY("examplerobotics"), json({ jobs: [ashbyJob("One"), ashbyJob("Two", other), ashbyJob("Three", other)] }));
    expect((await failure({ company: "Example Robotics" })).message).toContain("its adverts do not name this company");
    on(ASHBY("examplerobotics"), json({ jobs: [ashbyJob("One"), ashbyJob("Two", other)] }));
    expect((await run({ company: "example robotics" })).board.system).toBe("Ashby");
  });

  it.each(["Scale", "Remote", "Ramp", "Notion", "Linear", "ramp, Inc.", "Berlin", "Python", "Germany", "Salesforce"])("refuses %s on Ashby: an ordinary word in an advert is no name", async (name) => {
    const token = plainName(name);
    const word = `${token[0]!.toUpperCase()}${token.slice(1)}`;
    on(ASHBY(token), json({ jobs: [ashbyJob("Engineer", { descriptionPlain: `${word} your career with Cheese Ltd.` })] }));
    const err = await failure({ company: name });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err.message).toContain("is also a word, place or tool that any company's adverts can name, so its adverts cannot confirm whose board it is");
    expect(isUserInputError(err.message)).toBe(true);
  });

  it("does not pick one of two boards when the other's owner cannot be confirmed", async () => {
    on(GREENHOUSE("ramp"), json(ghBoard({ Engineering: [ghJob("Engineer", "Berlin", { company_name: "Ramp" })] })));
    on(ASHBY("ramp"), json({ jobs: [ashbyJob("Engineer", { descriptionPlain: "Ramp saves companies money." })] }));
    expect((await failure({ company: "Ramp" })).message).toMatch(/^Ambiguous company: .*greenhouse\.io\/ramp, https:\/\/jobs\.ashbyhq\.com\/ramp/);
  });

  it("stops the other systems when one asks us to slow down, and is not run again", async () => {
    let dropped = 0;
    vi.stubGlobal("fetch", async (target: string, init: RequestInit) => {
      asked.push(String(target));
      if (String(target).includes("ashbyhq")) return new Response("{}", { status: 429 });
      return new Promise((_, reject) => init.signal!.addEventListener("abort", () => { dropped++; reject(init.signal!.reason); }));
    });
    const call = executeWithTransientRetry(getDirectExecutor("company-open-jobs")!, { company: "Example Robotics" }, { slug: "company-open-jobs", capabilityType: "api" });
    await expect(call).rejects.toMatchObject({ code: "HTTP 429" });
    expect(dropped).toBe(4);
    expect(asked).toHaveLength(6);
  });

  it("says so when a system that could hold another board of that name did not answer", async () => {
    on(GREENHOUSE("figment"), json(ghBoard({ Engineering: [ghJob("Engineer", "Berlin", { company_name: "Figment" })] })));
    on(ASHBY("figment"), json({}, 503));
    expect((await run({ company: "Figment" })).notes.join(" ")).toContain("Ashby did not answer");
  });
});

describe("[success] finding the board on the company's website", () => {
  const ONE = ghBoard({ Engineering: [ghJob("Robot Engineer", "Berlin")] });

  it("follows the careers link and takes the board named there", async () => {
    on("https://example.com", html(`<a href="/about">About</a><a href="/company/careers">Careers</a>`));
    on("https://example.com/company/careers", html(`<script src="https://boards.greenhouse.io/embed/job_board/js?for=examplerobotics"></script>`));
    on(GREENHOUSE("examplerobotics"), json(ONE));
    const out = await run({ company: "example.com" });
    expect(out.board).toMatchObject({ found_by: "company_website", found_on: "https://example.com/company/careers" });
    expect(pagesAsked()).toEqual(["https://example.com", "https://example.com/company/careers"]);
    expect(asked).toContain("https://example.com/robots.txt");
  });

  it("takes a board from the home page only through a link about jobs", async () => {
    on("https://example.com", html(`<p>Our customer: <a href="https://jobs.ashbyhq.com/some-customer">their story</a></p><a href="https://boards.greenhouse.io/examplerobotics">We are hiring</a>`));
    on(GREENHOUSE("examplerobotics"), json(ONE));
    expect((await run({ company: "https://example.com" })).board.url).toBe("https://boards.greenhouse.io/examplerobotics");
  });

  it("tries /careers and /jobs when the home page links to neither, and reads four pages at most", async () => {
    on("https://example.com", html("<p>Hello</p>"));
    on("https://example.com/jobs", html(`<a href="https://examplerobotics.recruitee.com/">Jobs</a>`));
    on(RECRUITEE("examplerobotics"), json({ offers: [offer("Account Manager")] }));
    expect((await run({ company: "example.com" })).board.system).toBe("Recruitee");
    expect(pagesAsked()).toEqual(["https://example.com", "https://example.com/careers", "https://example.com/jobs"]);
  });

  it("always asks the caller to check whose board a page led to", async () => {
    on("https://example.com", html(`<a href="/careers">Careers</a>`));
    on("https://example.com/careers", html(`<a href="https://boards.greenhouse.io/examplerobotics">Open roles</a>`));
    on(GREENHOUSE("examplerobotics"), json(ONE));
    expect((await run({ company: "example.com" })).notes[0]).toBe("The board was found on https://example.com/careers. A company's page can also name another company's board, so check that this one is the company's own.");
  });

  it("names the other site when the domain leads to one, and follows the careers link there", async () => {
    on("https://acquired.example.com", redirect("https://www.parent.example.org/"));
    on("https://www.parent.example.org/", html(`<a href="/company/careers">Careers</a>`));
    on("https://www.parent.example.org/company/careers", html(`<a href="https://boards.greenhouse.io/examplerobotics">Open roles</a>`));
    on(GREENHOUSE("examplerobotics"), json(ONE));
    const out = await run({ company: "acquired.example.com" });
    expect(out.board.found_on).toBe("https://www.parent.example.org/company/careers");
    expect(out.notes[0]).toContain("acquired.example.com leads to another site, www.parent.example.org,");
    expect(out.notes[0]).toContain("a parent company or a new owner");
    expect(asked).toContain("https://www.parent.example.org/robots.txt");
  });

  const SOMEONE_ELSE = `<script src="https://boards.greenhouse.io/embed/job_board/js?for=someoneelse"></script><a href="https://jobs.ashbyhq.com/someoneelse">View jobs</a>`;
  it.each([
    ["a portfolio page", `<a href="/portfolio-jobs">Portfolio jobs</a>`, "/portfolio-jobs"],
    ["a portfolio page under a plain address", `<a href="/jobs-board">Jobs in our portfolio</a>`, "/jobs-board"],
    ["an article whose address mentions jobs", `<a href="/how-steve-jobs-built-apple">Read</a>`, "/how-steve-jobs-built-apple"],
    ["an article under a long address", `<a href="/what-the-jobs-report-means-for-us">Read</a>`, "/what-the-jobs-report-means-for-us"],
    ["an article in a blog folder", `<a href="/blog/our-jobs">Jobs report</a>`, "/blog/our-jobs"],
    ["a page about Steve Jobs", `<a href="/steve-jobs">Steve Jobs</a>`, "/steve-jobs"],
  ])("does not open %s", async (_name, link, path) => {
    on("https://example.com", html(link));
    on(`https://example.com${path}`, html(SOMEONE_ELSE));
    on(GREENHOUSE("someoneelse"), json(ONE));
    expect((await failure({ company: "example.com" })).message).toContain("No confident job board match");
    expect(pagesAsked()).not.toContain(`https://example.com${path}`);
    expect(boardsAsked()).toEqual([]);
  });

  it("does not take a board from the source of a page reached through a long link text, or titled as a portfolio page", async () => {
    const source = `<script src="https://boards.greenhouse.io/embed/job_board/js?for=someoneelse"></script>`;
    on(GREENHOUSE("someoneelse"), json(ONE));
    on("https://example.com", html(`<a href="/a">What the founder of our largest customer says about jobs</a>`));
    on("https://example.com/a", html(source));
    expect((await failure({ company: "example.com" })).message).toContain("No confident job board match");
    expect(pagesAsked()).toContain("https://example.com/a");
    on("https://example.com", html(`<a href="/jobs">Jobs</a>`));
    on("https://example.com/jobs", html(`<title>Portfolio careers</title>${source}`));
    expect((await failure({ company: "example.com" })).message).toContain("No confident job board match");
    expect(boardsAsked()).toEqual([]);
  });

  it("does not read the home page as a careers page when /careers leads back to it", async () => {
    on("https://example.com", html(`<script>{"customer":"https://jobs.ashbyhq.com/someoneelse"}</script>`));
    on("https://example.com/careers", redirect("/"));
    on("https://example.com/", html(`<script>{"customer":"https://jobs.ashbyhq.com/someoneelse"}</script>`));
    expect((await failure({ company: "example.com" })).message).toContain("the one page read at example.com does not lead to one");
    expect(boardsAsked()).toEqual([]);
  });

  it("takes the board a careers link redirects to, without opening the board's page", async () => {
    on("https://example.com", html(`<a href="/careers">Careers</a>`));
    on("https://example.com/careers", redirect("https://boards.greenhouse.io/examplerobotics"));
    on(GREENHOUSE("examplerobotics"), json(ONE));
    expect((await run({ company: "example.com" })).board).toMatchObject({ url: "https://boards.greenhouse.io/examplerobotics", found_on: "https://example.com/careers" });
    expect(boardsAsked()).toEqual([GREENHOUSE("examplerobotics")]);
  });

  it.each([["https://jobs.lever.co/example", "Lever"], ["https://apply.workable.com/example/", "Workable"]])("stops before a redirect to %s", async (address, system) => {
    on("https://example.com", html(`<a href="/careers">Careers</a>`));
    on("https://example.com/careers", redirect("/en/careers"));
    on("https://example.com/en/careers", redirect(address));
    const err = await failure({ company: "example.com" });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err.message).toContain(`example.com publishes its jobs on ${system}, which this tool does not read`);
    expect(asked.filter((url) => /lever\.co|workable\.com/.test(url))).toEqual([]);
  });

  it("gives up on a page that keeps redirecting, after three steps", async () => {
    for (let i = 0; i < 9; i++) on(`https://example.com${i ? `/${i}` : ""}`, redirect(`/${i + 1}`));
    expect(await failure({ company: "example.com" })).toMatchObject({ code: "redirect loop", retryable: false });
    expect(pagesAsked()).toHaveLength(4);
  });

  it("opens four pages at most, however many careers links there are", async () => {
    on("https://example.com", html(`<a href="/careers/0">Careers</a>`));
    for (let i = 0; i < 12; i++) on(`https://example.com/careers/${i}`, html(`<a href="/careers/${i + 1}">Open roles</a>`));
    expect((await failure({ company: "example.com" })).message).toContain("none of the 4 pages read");
    expect(pagesAsked()).toHaveLength(4);
  });

  it("gives a website nine seconds, also when its robots.txt hangs", async () => {
    const limits: number[] = [];
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      limits.push(ms);
      if (ms !== 9_000) return new AbortController().signal;
      setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), 30);
      return controller.signal;
    });
    try {
      on("https://example.com/robots.txt", () => new Promise<Response>(() => {}));
      await expect(findBoardOnSite("https://example.com", new AbortController().signal)).rejects.toBeInstanceOf(UpstreamUnavailableError);
      expect(limits).toContain(9_000);
    } finally { timeout.mockRestore(); }
  }, 2_000);

  const CUSTOMER = `<a href="https://jobs.ashbyhq.com/acme">Our customer Acme is hiring: see open roles</a>`;
  const withAcme = () => on(ASHBY("acme"), json({ jobs: [ashbyJob("Acme Engineer")] }));

  it.each([
    ["a card", CUSTOMER],
    ["a short link", `<h3>Our customer Acme</h3><a href="https://jobs.ashbyhq.com/acme">See open roles</a>`],
    ["a link with Acme's name", `<a href="https://jobs.ashbyhq.com/acme">Jobs at Acme</a>`],
  ])("follows the site's own careers link and not %s to a customer's board", async (_name, card) => {
    on("https://example.com", html(`${card}<a href="/careers">Careers</a>`));
    on("https://example.com/careers", html(`<a href="https://boards.greenhouse.io/examplerobotics">View open roles</a>`));
    on(GREENHOUSE("examplerobotics"), json(ONE)); withAcme();
    expect((await run({ company: "example.com" })).board).toMatchObject({ url: "https://boards.greenhouse.io/examplerobotics", found_on: "https://example.com/careers" });
    // The careers page names no board: the customer's is still no answer.
    on("https://example.com/careers", html("<p>Write to us.</p>"));
    asked = [];
    const err = await failure({ company: "example.com" });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err.message).toContain("https://example.com links to https://jobs.ashbyhq.com/acme, but not as the site's own careers link");
    expect(pagesAsked()).toContain("https://example.com/careers");
    expect(boardsAsked()).toEqual([]);
  });

  it("does not answer with a board that only a card on the home page, or a page behind a card, links to", async () => {
    on("https://example.com", html(CUSTOMER)); withAcme();
    expect((await failure({ company: "example.com" })).message).toContain("so it may be another company's");
    on("https://example.com", html(`<a href="/acme">What our largest customer says about finding people for its jobs</a>`));
    on("https://example.com/acme", html(`<a href="https://jobs.ashbyhq.com/acme">See open roles</a>`));
    expect((await failure({ company: "example.com" })).message).toContain("so it may be another company's");
    on("https://example.com/acme", redirect("https://jobs.ashbyhq.com/acme"));
    expect((await failure({ company: "example.com" })).message).toContain("so it may be another company's");
    expect(boardsAsked()).toEqual([]);
  });

  const SISTER = `<p>Our sister company Acme: jobs.ashbyhq.com/acme</p>`;
  const OLD_SCRIPT = `<script src="https://boards.greenhouse.io/embed/job_board/js?for=examplerobotics"></script>`;
  it.each([
    ["links to Lever and names a sister company's board", `<a href="https://jobs.lever.co/example">View open roles</a>${SISTER}`, "Lever"],
    ["links to Lever and keeps an old Greenhouse script", `<a href="https://jobs.lever.co/example">View open roles</a>${OLD_SCRIPT}`, "Lever"],
    ["links to Lever and to a board", `<a href="https://jobs.lever.co/example">View open roles</a><a href="https://jobs.ashbyhq.com/acme">Open roles</a>`, "Lever"],
    ["lists jobs on Lever one by one", `<a href="https://jobs.lever.co/example/1">Robot Engineer</a>${SISTER}`, "Lever"],
    ["loads its jobs from Lever", `<script>fetch("https:\\/\\/api.lever.co\\/v0\\/postings\\/example")</script>${SISTER}`, "Lever"],
    ["links to Rippling", `<a href="https://ats.rippling.com/example/jobs">View open roles</a>${OLD_SCRIPT}`, "Rippling"],
    ["links to a host nobody here knows", `<a href="https://example-jobs.example.net/">View open roles</a>${OLD_SCRIPT}`, "example-jobs.example.net"],
  ])("refuses when a careers page %s", async (_name, page, elsewhere) => {
    on("https://example.com", html(`<a href="/careers">Careers</a>`));
    on("https://example.com/careers", html(page));
    on(GREENHOUSE("examplerobotics"), json(ghBoard({ Engineering: [] }))); withAcme();
    const err = await failure({ company: "example.com" });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(isUserInputError(err.message)).toBe(true);
    expect(err.message).toContain(`and also to ${elsewhere}, which this tool does not read`);
    expect(boardsAsked()).toEqual([]);
  });

  it("follows the links about jobs on a careers page before it trusts a board that is only named there", async () => {
    on("https://example.com", html(`<a href="/careers">Careers</a>`));
    on("https://example.com/careers", html(`${SISTER}<a href="/careers/open">View open roles</a>`));
    on("https://example.com/careers/open", html(`<a href="https://jobs.lever.co/example">All jobs</a>`)); withAcme();
    expect((await failure({ company: "example.com" })).message).toContain("and also to Lever");
    on("https://example.com/careers/open", html("down", 503));
    expect(await failure({ company: "example.com" })).toBeInstanceOf(UpstreamUnavailableError);
    expect(boardsAsked()).toEqual([]);
  });

  it("is not put off by LinkedIn, or by a job link that is not there", async () => {
    on("https://example.com", html(`<a href="/careers">Careers</a>`));
    on("https://example.com/careers", html(`${OLD_SCRIPT}<a href="https://www.linkedin.com/company/example/jobs">See open roles on LinkedIn</a><a href="/careers/gone">Open roles</a>`));
    on(GREENHOUSE("examplerobotics"), json(ONE));
    expect((await run({ company: "example.com" })).open_jobs).toBe(1);
  });

  it("refuses an empty board that only the page's source names, and answers zero for one the careers link leads to", async () => {
    on("https://example.com", html(`<a href="/careers">Careers</a>`));
    on("https://example.com/careers", html(OLD_SCRIPT));
    on(GREENHOUSE("examplerobotics"), json(ghBoard({ Engineering: [] })));
    const err = await failure({ company: "example.com" });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err.message).toContain("no link about jobs leads there and it is empty");
    on("https://example.com/careers", html(`<a href="https://boards.greenhouse.io/examplerobotics">View open roles</a>`));
    expect((await run({ company: "example.com" })).open_jobs).toBe(0);
  });

  it.each([["a guessed address", "<p>Hello</p>", "/careers", "/jobs"], ["a careers link", `<a href="/join-us">Join us</a><a href="/company/jobs">All jobs at our company</a>`, "/join-us", "/company/jobs"]])("stops at a refusal on %s", async (_name, home, refused, other) => {
    on("https://example.com", html(home));
    on(`https://example.com${refused}`, html("no", 403));
    on(`https://example.com${other}`, html(`<a href="https://boards.greenhouse.io/examplerobotics">Open roles</a>`));
    on(GREENHOUSE("examplerobotics"), json(ONE));
    expect(isCapabilityRefusal(await failure({ company: "example.com" }))).toBe(true);
    expect(pagesAsked()).toEqual(["https://example.com", `https://example.com${refused}`]);
  });

  it.each(["https://boards.greenhouse.io/", "https://ats.rippling.com/example/jobs"])("does not open %s when a careers link redirects there", async (address) => {
    on("https://example.com", html(`<a href="/careers">Careers</a>`));
    on("https://example.com/careers", redirect(address));
    expect(isCapabilityRefusal(await failure({ company: "example.com" }))).toBe(true);
    expect(asked.filter((url) => /greenhouse|rippling/.test(url))).toEqual([]);
  });

  it("never follows a careers link to another site", async () => {
    on("https://example.com", html(`<a href="https://example.org/careers">Careers</a>`));
    expect((await failure({ company: "example.com" })).message).toContain("No confident job board match");
    expect(asked.some((url) => url.includes("example.org"))).toBe(false);
  });
});

describe("[not-found] a board that cannot be found is a free failure, never zero jobs", () => {
  const isFree = (err: Error) => {
    expect(err).toBeInstanceOf(CapabilityRefusalError);
    expect(isCapabilityRefusal(err)).toBe(true);
    // The stored text alone must be read the same way.
    expect(isUserInputError(err.message)).toBe(true);
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
  };

  it("for a name no system knows", async () => {
    const err = await failure({ company: "Example Robotics" });
    isFree(err);
    expect(err.message).toContain("This does not mean the company has no open jobs");
  });

  it("for a board address that does not exist", async () => {
    const err = await failure({ company: "https://boards.greenhouse.io/nobody" });
    isFree(err);
    expect(err.message).toBe("No confident job board match: Greenhouse's public service has no board called nobody.");
  });

  it("for a website whose pages lead to no board", async () => {
    on("https://example.com", html(`<a href="/careers">Careers</a>`));
    on("https://example.com/careers", html("<p>Write to us.</p>"));
    const err = await failure({ company: "example.com" });
    isFree(err);
    expect(err.message).toContain("none of the 2 pages read at example.com");
    // Guessed addresses that are not there are not pages.
    on("https://example.org", html("<p>Hello</p>"));
    expect((await failure({ company: "example.org" })).message).toContain("the one page read at example.org does not lead to one on Greenhouse, Ashby or Recruitee");
  });

  it("for a website that uses a system this tool does not read, by name", async () => {
    on("https://example.com", html(`<a href="https://jobs.lever.co/example">Careers</a>`));
    const err = await failure({ company: "example.com" });
    isFree(err);
    expect(err.message).toContain("publishes its jobs on Lever, which this tool does not read");
    expect(asked.some((url) => url.includes("lever.co"))).toBe(false);
  });

  it("for a board of another company with the same address", async () => {
    on(GREENHOUSE("mercury"), json(ghBoard({ Engineering: [ghJob("Engineer", "Berlin", { company_name: "Mercury Insurance" })] })));
    const err = await failure({ company: "Mercury" });
    isFree(err);
    expect(err.message).toContain("it belongs to Mercury Insurance");
  });

  it("for a name that only an empty board carries: whose it is cannot be checked", async () => {
    on(GREENHOUSE("figment"), json(ghBoard({ Engineering: [] })));
    const err = await failure({ company: "Figment" });
    isFree(err);
    expect(err.message).toContain("lists no open jobs, so whose it is could not be checked");
  });

  it("for two companies of one name: both boards are listed", async () => {
    on(GREENHOUSE("figment"), json(ghBoard({ Engineering: [ghJob("Engineer", "Berlin", { company_name: "Figment" })] })));
    on(RECRUITEE("figment"), json({ offers: [offer("Seller", { company_name: "Figment B.V." })] }));
    const err = await failure({ company: "Figment" });
    isFree(err);
    expect(err.message).toContain("https://boards.greenhouse.io/figment, https://figment.recruitee.com");
  });

  it("for a website that leads only to a talent pool", async () => {
    on("https://example.com", html(`<a href="https://boards.greenhouse.io/examplerobotics">Careers</a>`));
    on(GREENHOUSE("examplerobotics"), json(ghBoard({ Talent: [ghJob("Join our talent pool", "Berlin")] })));
    const err = await failure({ company: "example.com" });
    isFree(err);
    expect(err.message).toContain("only talent pools or open applications");
  });

  it.each([[{}], [{ company: "  " }], [{ company: 7 }], [{ company: "株式会社" }], [{ company: "Figment", limit: "many" }], [{ company: "Figment", country: "Atlantis" }], [{ company: "x".repeat(2001) }]])("for an input it cannot use: %j", async (input) => {
    const err = await failure(input);
    expect(isCapabilityRefusal(err) || isUserInputError(err.message), err.message).toBe(true);
    expect(asked).toEqual([]);
  });
});

describe("[upstream-failure] a system or site that does not answer is never read as no jobs", () => {
  it.each([[503, true], [500, true], [429, true], [401, false], [403, false]])("HTTP %i from a job-board system", async (status) => {
    on(GREENHOUSE("examplerobotics"), json({ error: "x" }, status as number));
    const err = await failure({ company: "https://boards.greenhouse.io/examplerobotics" });
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(boardsAsked()).toHaveLength(1);
  });

  it("a name that is found nowhere while one system is silent", async () => {
    on(ASHBY("figment"), () => { throw new TypeError("fetch failed"); });
    expect(await failure({ company: "Figment" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it.each([
    ["no departments", { jobs: [] }],
    ["a job without a title", ghBoard({ Engineering: [ghJob("", "Berlin")] })],
    ["a job without an address", ghBoard({ Engineering: [ghJob("Engineer", "Berlin", { absolute_url: null })] })],
    ["a list", []],
  ])("an answer in a shape that is not a board: %s", async (_name, body) => {
    on(GREENHOUSE("examplerobotics"), json(body));
    const err = await failure({ company: "https://boards.greenhouse.io/examplerobotics" });
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(err.message).toContain("unexpected shape");
  });

  it("an answer that is not JSON", async () => {
    on(GREENHOUSE("examplerobotics"), html("maintenance"));
    expect(await failure({ company: "https://boards.greenhouse.io/examplerobotics" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it("a website that is down", async () => {
    on("https://example.com", html("down", 503));
    expect(await failure({ company: "example.com" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it("a website that refuses us, or whose robots.txt does: it stops there", async () => {
    on("https://example.com", html("no", 403));
    expect(isCapabilityRefusal(await failure({ company: "example.com" }))).toBe(true);
    expect(pagesAsked()).toEqual(["https://example.com"]);
    asked = [];
    on("https://closed.example.org/robots.txt", () => new Response("User-agent: *\nDisallow: /", { headers: { "content-type": "text/plain" } }));
    expect(isCapabilityRefusal(await failure({ company: "closed.example.org" }))).toBe(true);
    expect(pagesAsked()).toEqual([]);
  });

  it("a private address is refused before any request", async () => {
    expect((await failure({ company: "private.example.com" })).message).toContain("restricted address");
    expect(pagesAsked()).toEqual([]);
  });
});

describe("addresses, names and places", () => {
  it.each([
    ["https://job-boards.greenhouse.io/figma/jobs/1", "greenhouse", "figma"],
    ["https://boards.greenhouse.io/embed/job_board?for=figma", "greenhouse", "figma"],
    ["https://jobs.ashbyhq.com/Some%20Name/123", "ashby", "Some Name"],
    ["https://tellent.recruitee.com/o/x", "recruitee", "tellent"],
  ])("%s", (address, system, token) => expect(parseBoardAddress(address)).toEqual({ system, token }));

  it.each(["https://www.recruitee.com/", "https://boards.greenhouse.io/", "https://jobs.ashbyhq.com/%", "https://evil.example.com/boards.greenhouse.io/figma", "https://recruitee.com.example.com/", "https://jobs.ashbyhq.com/..%2f..%2fx"])("%s is no board", (address) => {
    expect(parseBoardAddress(address)).toBeNull();
  });

  it("finds a board in script data with escaped slashes, once", () => {
    expect(boardsInSource(String.raw`{"url":"https:\/\/jobs.ashbyhq.com\/figment\/1","b":"https:\u002f\u002fjobs.ashbyhq.com\u002ffigment"}`)).toEqual([{ system: "ashby", token: "figment" }]);
  });

  it("finds a board in an encoded address, and no company in the encoding itself", () => {
    expect(boardsInSource(`<a href="/go?u=https%3A%2F%2Fexamplerobotics.recruitee.com%2Fo%2Fone&x=1">`)).toEqual([{ system: "recruitee", token: "examplerobotics" }]);
    expect(boardsInSource(`<a href="/go?u=https%253A%252F%252Fjobs.ashbyhq.com%252Facme&x=1">`)).toEqual([{ system: "ashby", token: "acme" }]);
    expect(boardsInSource(`%2F%2Fexamplerobotics.recruitee.com`)).toEqual([]);
  });

  it.each([["Tiffany & Co.", "tiffany"], ["Stripe, Inc.", "stripe"], ["N26 GmbH", "n26"], ["Procter & Gamble Co.", "procter and gamble"], ["Nestlé S.A.", "nestle"], ["SE", "se"]])("%s is compared as %s", (name, plain) => expect(plainName(name)).toBe(plain));

  it.each([
    ["Berlin", ["DE"]], ["San Francisco, CA", ["US"]], ["Toronto, ON", ["CA"]], ["Remote - US", ["US"]], ["Dublin or London", ["GB", "IE"]], ["Leipzig, DE", ["DE"]], ["Paris, Texas", ["US"]],
    ["US, Canada", ["CA", "US"]], ["Germany, France", ["DE", "FR"]], ["Remote - US, Canada", ["CA", "US"]], ["Remote (US, UK)", ["GB", "US"]], ["DE, FR", ["DE", "FR"]], ["US - Remote, Canada", ["CA", "US"]],
    ["London, UK, Germany", ["DE", "GB"]], ["Georgia, US", ["US"]], ["Cuba, MO", ["US"]], ["Lebanon, NH", ["US"]], ["Los Angeles, CA, US", ["US"]], ["Singapore, Singapore", ["SG"]],
    ["Chisinau, MD", ["MD"]], ["Tirana, AL", ["AL"]], ["Podgorica, ME", ["ME"]], ["Tunis, TN", ["TN"]], ["Casablanca, MA", ["MA"]], ["Jakarta, ID", ["ID"]],
    ["Baltimore, MD", ["US"]], ["Boston, MA", ["US"]], ["Nashville, TN", ["US"]], ["Athens, GA", ["US"]], ["Boise, ID", ["US"]],
    ["Cali, CO", ["CO"]], ["Cartagena, CO", ["CO"]], ["Cordoba, AR", ["AR"]], ["Córdoba, AR", ["AR"]], ["Netanya, IL", ["IL"]], ["Bali, ID", ["ID"]], ["Fes, MA", ["MA"]], ["Mosta, MT", ["MT"]], ["Perth, WA", ["AU"]],
    ["Boulder, CO", ["US"]], ["Bentonville, AR", ["US"]], ["Evanston, IL", ["US"]], ["Cambridge, MA", ["US"]], ["Bozeman, MT", ["US"]], ["Seattle, WA", ["US"]], ["Greater Boston, MA", ["US"]], ["Building 5, Cupertino, CA", ["US"]], ["Smalltown, TX", ["US"]],
    ["Ontario, CA", ["US"]], ["London, Ontario, CA", ["CA"]], ["Batumi, Georgia", ["GE"]], ["Atlanta, Georgia", ["US"]], ["Remote, CO", []], ["Remote - GA", []], ["Villa Nueva, Georgia", []],
    ...Object.keys(US_STATES).filter((code) => resolveCountryAlpha2(code)).map((code): [string, string[]] => [`Smalltown, ${code}`, []]),
    ["Springfield, DE", []], ["Georgia", []], ["CA", []], ["N/A", []], ["EMEA", []], ["", []],
  ])("%s lies in %j", (place, countries) => expect(countriesIn(place).sort()).toEqual(countries));
});

describe("a company name in adverts", () => {
  it.each([
    ["Figment", "Figment builds tools. Visit www.figment.com or careers@figment.com.", 1, false],
    ["figment", "At Figment we draw.", 1, false],
    ["Figment", "It was a figment of the mind.", 0, true],
    ["OpenFig", "Join OpenFig", 1, false],
    ["n8n", "n8n is a tool", 1, false],
    ["Bank of Example", "Bank of Example hires", 1, false],
    ["Ramp", "Ramp up fast", 1, true],
    ["Figment", "Figments and Figment2 are others", 0, false],
  ])("%s in %j", (name, advert, share, ordinaryWord) => expect(mentionsIn([advert], name)).toEqual({ share, ordinaryWord }));

  it("is no evidence when the board's own jobs are in a place or work with a tool of that name", () => {
    const advert = ["Figment is great"];
    const job = (title: string, place = "Berlin") => [{ title, locations: [place] }];
    expect(mentionsIn(advert, "Figment", job("Robot Engineer")).ordinaryWord).toBe(false);
    expect(mentionsIn(advert, "Figment", job("Partner at Figment")).ordinaryWord).toBe(false);
    expect(mentionsIn(advert, "Figment", job("Senior Figment Developer")).ordinaryWord).toBe(true);
    expect(mentionsIn(advert, "Figment", job("Seller", "Figment, Germany")).ordinaryWord).toBe(true);
  });
});

describe("[success] an answer Greenhouse gave on 2027-01-01", () => {
  const recording = JSON.parse(readFileSync(new URL("./__fixtures__/company-open-jobs.live.json", import.meta.url), "utf8")) as UpstreamRecording;
  const manifest = loadManifest("company-open-jobs");

  it("meets the manifest's known answer and its declared fields", async () => {
    expect(recording.input).toEqual(manifest.test_fixtures!.known_answer!.input);
    vi.stubGlobal("fetch", createReplayFetch(recording.exchanges).fetch);
    const out = await run(recording.input);
    expect(judgeKnownAnswer(manifest, out)).toEqual([]);
    expect(Object.keys(out).sort()).toEqual(Object.keys(manifest.output_field_reliability!).sort());
    expect(out.by_country).toEqual([{ country_code: "US", jobs: 5 }, { country_code: "GB", jobs: 1 }]);
  });

  it("fails the known answer when the board comes back empty", async () => {
    const empty = structuredClone(recording);
    for (const { response } of empty.exchanges) response.body = JSON.stringify({ departments: [] });
    vi.stubGlobal("fetch", createReplayFetch(empty.exchanges).fetch);
    expect(judgeKnownAnswer(manifest, await run(empty.input))).not.toEqual([]);
  });
});
