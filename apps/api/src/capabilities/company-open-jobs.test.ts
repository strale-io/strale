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
import { MAX_CAREERS_PAGE_BYTES } from "../lib/resource-limits.js";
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
const boardsAsked = () => asked.filter((url) => /(?:greenhouse\.io|ashbyhq\.com|recruitee\.com)$/.test(new URL(url).hostname));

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

describe("finding the board on the company's website", () => {
  const SITE = "https://examplerobotics.example";
  const OWN = "https://boards.greenhouse.io/examplerobotics";
  const LEVER = `<a href="https://jobs.lever.co/examplerobotics">View open roles</a>`;
  const SCRIPT = (token: string) => `<script src="https://boards.greenhouse.io/embed/job_board/js?for=${token}"></script>`;
  const ownBoard = (jobs: unknown[] = [ghJob("Robot Engineer", "Berlin")]) => on(GREENHOUSE("examplerobotics"), json(ghBoard({ Engineering: jobs })));
  /** Acme has open jobs on all three systems. */
  const withAcme = () => {
    on(ASHBY("acme"), json({ jobs: [ashbyJob("Acme Engineer")] }));
    on(GREENHOUSE("acme"), json(ghBoard({ Engineering: [ghJob("Acme Engineer", "Berlin", { company_name: "Acme" })] })));
    on(RECRUITEE("acme"), json({ offers: [offer("Acme Seller", { company_name: "Acme" })] }));
  };
  const site = (pages: Record<string, string>) => { for (const [path, body] of Object.entries(pages)) on(`${SITE}${path}`, html(body)); };
  const refused = async (company = SITE) => {
    const err = await failure({ company });
    expect(err).toBeInstanceOf(CapabilityRefusalError);
    expect(isUserInputError(err.message)).toBe(true);
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    return err;
  };

  it("follows the careers link and answers with the board that gives the domain's name", async () => {
    site({ "": `<a href="/about">About</a><a href="/company/careers">Careers</a>`, "/company/careers": `${SCRIPT("examplerobotics")}<a href="/company/jobs">All jobs</a>` }); ownBoard();
    const out = await run({ company: SITE });
    expect(out.board).toMatchObject({ url: OWN, found_by: "company_website", found_on: `${SITE}/company/careers` });
    expect(out.notes[0]).toBe(`The board was found on ${SITE}/company/careers, and the company name it gives is the same as the name of examplerobotics.example.`);
    expect(asked).toContain(`${SITE}/robots.txt`);
    expect(pagesAsked()).toEqual([SITE, `${SITE}/company/careers`]);
    expect(boardsAsked()).toEqual([GREENHOUSE("examplerobotics")]);
  });

  // A board's own word decides. Each row: the host asked, the board's address, the name it gives, whether that is a match.
  it.each([
    ["examplerobotics.example", "examplerobotics", "Example Robotics", true],
    ["www.examplerobotics.example", "examplerobotics", "Example Robotics GmbH", true],
    ["careers.example-robotics.example", "examplerobotics", "EXAMPLE ROBOTICS, Inc.", true],
    ["examplerobotics.co.uk", "robots-uk", "Example Robotics", true],
    ["examplerobotics.example", "examplerobotics", "Examplerobotics.example", true],
    ["examplerobotics.example", "examplerobotics", "Example Robotics Insurance", false],
    ["examplerobotics.example", "examplerobotics", "Example", false],
    ["example.com", "examplerobotics", "Example Robotics", false],
    ["acme.examplerobotics.example", "examplerobotics", "Example Robotics", false],
    ["examplerobotics.example", "examplerobotics", null, false],
  ])("%s with the board %s of %s: %s", async (host, token, companyName, matches) => {
    on(`https://${host}`, html(`<a href="https://boards.greenhouse.io/${token}">Careers</a>`));
    on(GREENHOUSE(token), json(ghBoard({ Engineering: [ghJob("Robot Engineer", "Berlin", { company_name: companyName })] })));
    if (matches) expect((await run({ company: `https://${host}` })).open_jobs).toBe(1);
    else expect((await refused(`https://${host}`)).message).toContain(`https://boards.greenhouse.io/${token}`);
  });

  it("compares the address of an Ashby board, which gives no name", async () => {
    site({ "": `<a href="https://jobs.ashbyhq.com/Example-Robotics">Careers</a>` });
    on(ASHBY("Example-Robotics"), json({ jobs: [ashbyJob("Robot Engineer", { descriptionPlain: "We build small robots." })] }));
    const out = await run({ company: SITE });
    expect(out.open_jobs).toBe(1);
    expect(out.notes[0]).toContain("its address is the same as the name of examplerobotics.example");
  });

  // Wrong company: the site has no board of its own that this tool can read, and names Acme's.
  const ACME = (system: string) => ({ ashby: "https://jobs.ashbyhq.com/acme", greenhouse: "https://boards.greenhouse.io/acme", recruitee: "https://acme.recruitee.com/" })[system]!;
  const SHAPES: Array<[string, (acme: string) => Record<string, string>]> = [
    ["a card on the home page linking \"Jobs\", beside the site's own /careers", (acme) => ({ "": `<div>Acme <a href="${acme}">Jobs</a></div><a href="/careers">Careers</a>`, "/careers": "<p>Write to us.</p>" })],
    ["a card on the home page linking \"We're hiring\", with the own jobs on Lever", (acme) => ({ "": `<a href="${acme}">We're hiring</a><a href="/careers">Careers</a>`, "/careers": LEVER })],
    ["a short \"Open roles\" link on a site with no careers page", (acme) => ({ "": `<a href="${acme}">Open roles</a>` })],
    ["a customer story", (acme) => ({ "": `<a href="${acme}">Our customer Acme is hiring: see open roles</a>` })],
    ["\"Jobs at Acme\" on a careers page, own roles on an unknown host", (acme) => ({ "": `<a href="/careers">Careers</a>`, "/careers": `<a href="${acme}">Jobs at Acme</a><a href="https://examplerobotics-jobs.example.net/">View open roles</a>` })],
    ["\"Jobs at Acme\" on a careers page, own roles on /careers/open", (acme) => ({ "": `<a href="/careers">Careers</a>`, "/careers": `<a href="${acme}">Jobs at Acme</a><a href="/careers/open">View open roles</a>`, "/careers/open": "<p>Robot Engineer</p>" })],
    ["\"Jobs at Acme\" on a careers page, own roles as single Lever links", (acme) => ({ "": `<a href="/careers">Careers</a>`, "/careers": `<a href="${acme}">Jobs at Acme</a><a href="https://jobs.lever.co/examplerobotics/1">Robot Engineer</a>` })],
    ["an agency's /jobs page with one client's job", (acme) => ({ "": `<a href="/jobs">Jobs</a>`, "/jobs": `<h3>Engineer at Acme</h3><a href="${acme}">View job</a>` })],
    ["a page /companies/acme/jobs", (acme) => ({ "": `<a href="/companies/acme/jobs">Jobs</a>`, "/companies/acme/jobs": `<a href="${acme}">Open roles</a>` })],
    ["a careers page naming it in a script", (acme) => ({ "": `<a href="/careers">Careers</a>`, "/careers": `<script>{"client":"${acme}"}</script>` })],
  ];
  it.each(SHAPES.flatMap(([name, pages]) => ["ashby", "greenhouse", "recruitee"].map((system) => [name, system, pages] as const)))("never answers with Acme's jobs: %s (%s)", async (_name, system, pages) => {
    site(pages(ACME(system))); withAcme();
    const err = await refused();
    expect(err.message).toContain(ACME(system).replace(/\/$/, ""));
    expect(JSON.stringify(err)).toContain("send its address as 'company'");
    expect(boardsAsked().length).toBeLessThanOrEqual(1);
  });

  it("finds its own board beside another company's, wherever each is named", async () => {
    site({ "": `<a href="${ACME("ashby")}">Jobs</a><a href="/careers">Careers</a>`, "/careers": `<a href="${ACME("greenhouse")}">Open roles</a>${SCRIPT("examplerobotics")}` });
    withAcme(); ownBoard();
    expect((await run({ company: SITE })).board).toMatchObject({ url: OWN, found_on: `${SITE}/careers` });
    expect(boardsAsked()).toEqual([GREENHOUSE("examplerobotics")]);
  });

  // False zero: the board is the company's own and empty.
  it.each([
    ["a footer link \"Careers\", while /jobs leads to Lever", { "": `<header><a href="/jobs">Jobs</a></header><footer><a href="BOARD">Careers</a></footer>`, "/jobs": LEVER }],
    ["a careers page that also links to Lever", { "": `<a href="/careers">Careers</a>`, "/careers": `<a href="BOARD">Open roles</a>${LEVER}` }],
    ["a careers page that also links to an unknown host", { "": `<a href="/careers">Careers</a>`, "/careers": `<a href="BOARD">Open roles</a><a href="https://examplerobotics-jobs.example.net/">View open roles</a>` }],
    ["a careers page that also links to /careers/open", { "": `<a href="/careers">Careers</a>`, "/careers": `<a href="BOARD">Open roles</a><a href="/careers/open">View open roles</a>`, "/careers/open": "<p>Robot Engineer</p>" }],
    ["an old script beside a Lever link", { "": `<a href="/careers">Careers</a>`, "/careers": `<script src="BOARD"></script>${LEVER}` }],
    ["a careers link and nothing else", { "": `<a href="BOARD">Careers</a>` }],
  ])("never answers zero jobs from a website: %s", async (_name, pages) => {
    ownBoard([]);
    on(ASHBY("examplerobotics"), json({ jobs: [] }));
    on(RECRUITEE("examplerobotics"), json({ offers: [] }));
    for (const board of [OWN, "https://jobs.ashbyhq.com/examplerobotics", "https://examplerobotics.recruitee.com/"]) {
      site(Object.fromEntries(Object.entries(pages as Record<string, string>).map(([path, body]) => [path, body.replace("BOARD", board)])));
      expect((await refused()).message).toContain(board.replace(/\/$/, ""));
    }
  });

  it("refuses its own board when that holds only a talent pool", async () => {
    site({ "": `<a href="${OWN}">Careers</a>` }); ownBoard([ghJob("Join our talent pool", "Berlin")]);
    expect((await refused()).message).toContain("which lists no open jobs now");
  });

  it("still answers when a filter matches none of the jobs on its own board", async () => {
    site({ "": `<a href="${OWN}">Careers</a>` }); ownBoard();
    expect(await run({ company: SITE, country: "FR" })).toMatchObject({ open_jobs: 1, matching_jobs: 0 });
  });

  it("does not choose between two boards of the company's name", async () => {
    site({ "": `<a href="${OWN}">Careers</a><a href="https://examplerobotics.recruitee.com/">Jobs</a>` });
    expect((await refused()).message).toBe(`Ambiguous company: examplerobotics.example leads to more than one job board of that name. Boards: ${OWN}, https://examplerobotics.recruitee.com.`);
    expect(boardsAsked()).toEqual([]);
  });

  it("refuses the board of a new owner that the domain now leads to, and keeps one of the same name there", async () => {
    on(SITE, redirect("https://www.parent.example.org/"));
    on("https://www.parent.example.org/", html(`<a href="/company/careers">Careers</a>`));
    on("https://www.parent.example.org/company/careers", html(`<a href="https://boards.greenhouse.io/parent">Open roles</a>`));
    on(GREENHOUSE("parent"), json(ghBoard({ Engineering: [ghJob("Engineer", "Berlin", { company_name: "Parent" })] })));
    expect((await refused()).message).toContain("That board belongs to Parent, which is not the name of examplerobotics.example");
    expect(asked).toContain("https://www.parent.example.org/robots.txt");
    on("https://www.parent.example.org/company/careers", html(SCRIPT("examplerobotics"))); ownBoard();
    expect((await run({ company: SITE })).board.found_on).toBe("https://www.parent.example.org/company/careers");
  });

  it("tries /careers and /jobs when the home page links to neither", async () => {
    site({ "": "<p>Hello</p>", "/jobs": `<a href="https://examplerobotics.recruitee.com/">Jobs</a>` });
    on(RECRUITEE("examplerobotics"), json({ offers: [offer("Account Manager")] }));
    expect((await run({ company: SITE })).board.system).toBe("Recruitee");
    expect(pagesAsked()).toEqual([SITE, `${SITE}/careers`, `${SITE}/jobs`]);
  });

  it("takes the board a careers link redirects to, without opening the board's page", async () => {
    site({ "": `<a href="/careers">Careers</a>` });
    on(`${SITE}/careers`, redirect(OWN)); ownBoard();
    expect((await run({ company: SITE })).board).toMatchObject({ url: OWN, found_on: `${SITE}/careers` });
    expect(boardsAsked()).toEqual([GREENHOUSE("examplerobotics")]);
  });

  it.each([["https://jobs.lever.co/example", "Lever"], ["https://apply.workable.com/example/", "Workable"], ["https://ats.rippling.com/example/jobs", "Rippling"]])("stops before a redirect to %s", async (address, system) => {
    site({ "": `<a href="/careers">Careers</a>` });
    on(`${SITE}/careers`, redirect("/en/careers"));
    on(`${SITE}/en/careers`, redirect(address));
    expect((await refused()).message).toContain(`examplerobotics.example leads to a job board on ${system}, which this tool does not read`);
    expect(asked.filter((url) => /lever\.co|workable\.com|rippling/.test(url))).toEqual([]);
  });

  it("does not open the job-board host itself when a careers link redirects there", async () => {
    site({ "": `<a href="/careers">Careers</a>` });
    on(`${SITE}/careers`, redirect("https://boards.greenhouse.io/"));
    await refused();
    expect(boardsAsked()).toEqual([]);
  });

  it("gives up on a page that keeps redirecting, after three steps", async () => {
    for (let i = 0; i < 9; i++) on(`https://example.com${i ? `/${i}` : ""}`, redirect(`/${i + 1}`));
    expect(await failure({ company: "example.com" })).toMatchObject({ code: "redirect loop", retryable: false });
    expect(pagesAsked()).toHaveLength(4);
  });

  it("opens four pages at most, however many careers links there are", async () => {
    site({ "": `<a href="/careers/0">Careers</a>` });
    for (let i = 0; i < 12; i++) on(`${SITE}/careers/${i}`, html(`<a href="/careers/${i + 1}">Open roles</a>`));
    expect((await refused()).message).toContain("none of the 4 pages read");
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
      await expect(findBoardOnSite("https://example.com", () => false, new AbortController().signal)).rejects.toBeInstanceOf(UpstreamUnavailableError);
      expect(limits).toContain(9_000);
    } finally { timeout.mockRestore(); }
  }, 2_000);

  it("gives the site's failure, not a refusal, when a page that could settle it did not answer", async () => {
    site({ "": `<a href="${ACME("ashby")}">Jobs</a><a href="/careers">Careers</a>` }); withAcme();
    on(`${SITE}/careers`, html("down", 503));
    expect(await failure({ company: SITE })).toBeInstanceOf(UpstreamUnavailableError);
    // One that is not there settles nothing.
    on(`${SITE}/careers`, html("gone", 404));
    expect((await refused()).message).toContain(ACME("ashby"));
    expect(boardsAsked()).toEqual([]);
  });

  it.each([["a guessed address", "<p>Hello</p>", "/careers", "/jobs"], ["a careers link", `<a href="/join-us">Join us</a><a href="/company/jobs">All jobs at our company</a>`, "/join-us", "/company/jobs"]])("stops at a refusal on %s", async (_name, home, closed, other) => {
    site({ "": home, [other]: `<a href="${OWN}">Open roles</a>` }); ownBoard();
    on(`${SITE}${closed}`, html("no", 403));
    expect(isCapabilityRefusal(await failure({ company: SITE }))).toBe(true);
    expect(pagesAsked().at(-1)).toBe(`${SITE}${closed}`);
    expect(boardsAsked()).toEqual([]);
  });

  // ── Which address of a website is taken ──

  const PLATFORM = "https://www.hostpad.com";
  /** A shared platform's own board, named on every page it serves. */
  const withPlatform = (...addresses: string[]) => {
    for (const address of addresses) on(address, html(`<a href="https://boards.greenhouse.io/hostpad">Jobs at Hostpad</a>`));
    on(GREENHOUSE("hostpad"), json(ghBoard({ Engineering: [ghJob("Platform Engineer", "Berlin", { company_name: "Hostpad" })] })));
  };

  it.each([
    "", "/", "/careers", "/careers/", "/Careers", "/jobs", "/join-us", "/about/careers", "/company/careers", "/about-us/jobs", "/karriere", "/vacatures", "/karri%C3%A4r", "/karriär", "/ledige-stillinger", "/lediga-jobb",
    "/en", "/de/", "/en-us", "/en-eu/", "/pt_BR", "/us/careers", "/en/careers", "/de/karriere/", "/fr-ca/about/careers",
  ])("takes a site's main address or careers page: %s", async (path) => {
    withPlatform(new URL(`${PLATFORM}${path}`).href, `${PLATFORM}${path}`);
    expect((await run({ company: `${PLATFORM}${path}` })).open_jobs).toBe(1);
  });

  const ELSEWHERE = [
    "/acme/Careers-at-Acme-123", "/acme", "/acme/careers", "/acme/jobs/", "/companies/acme", "/companies/acme/jobs", "/company/acme/careers", "/careers/acme", "/jobs/acme", "/jobs/123", "/en/acme", "/en/acme/careers", "/en/de/careers",
    "/hp", "/hp/careers", "/careers-at-acme", "/en/careers/acme", "/about", "/about/acme", "/careers;tenant=acme", "/careers%2Facme", "//careers", "/careers//", "/~acme", "/@acme", "/careers/../acme", "/careers.html",
    "/?company=acme", "?company=acme", "/careers?company=acme", "/jobs?c=12", "/?acme", "/careers?utm_source=x", "/#acme", "/careers#/acme", "/#/companies/acme/jobs", "/en?org=acme",
  ];
  it.each([...ELSEWHERE.map((path) => `${PLATFORM}${path}`), "https://acme@www.hostpad.com/", "https://acme:x@www.hostpad.com/careers", "https://www.hostpad.com:8443/", "www.hostpad.com/acme", "http://hostpad.com/acme"])("refuses any other address before it opens a page: %s", async (address) => {
    withPlatform(new URL(address.startsWith("http") ? address : `https://${address}`).href, address);
    const err = await refused(address);
    expect(err.message).toMatch(/^'company' must be /);
    expect(JSON.stringify(err)).toContain("main address of the company's own website");
    expect(JSON.stringify(err)).toContain("job board");
    expect(asked).toEqual([]);
  });

  it.each(ELSEWHERE.filter((path) => path.startsWith("/") && !path.startsWith("//") && !path.includes("..")))("refuses a front page that redirects to %s", async (path) => {
    on("https://hostpad.com", redirect(`${PLATFORM}${path}`));
    withPlatform(`${PLATFORM}${path}`);
    const err = await refused("https://hostpad.com");
    expect(err.message).toContain(`https://hostpad.com leads to ${new URL(`${PLATFORM}${path}`).href}`);
    expect(JSON.stringify(err)).toContain("main address of the company's own website");
    expect(boardsAsked()).toEqual([]);
  });

  it("refuses a careers link or a guessed address that redirects to such a page, in one step or more", async () => {
    for (const home of [`<a href="/careers">Careers</a>`, "<p>Hello</p>"]) {
      on("https://hostpad.com", html(home));
      on("https://hostpad.com/careers", redirect("/jobs"));
      on("https://hostpad.com/jobs", redirect("/acme/Careers-at-Acme-123"));
      withPlatform("https://hostpad.com/acme/Careers-at-Acme-123");
      expect((await refused("hostpad.com")).message).toContain("https://hostpad.com/careers leads to https://hostpad.com/acme/Careers-at-Acme-123");
      expect(boardsAsked()).toEqual([]);
    }
  });

  it("reads a careers link that only gains a slash, \"www.\" or https", async () => {
    site({ "": `<a href="http://examplerobotics.example/careers/search">Open roles</a>` }); ownBoard();
    on("http://examplerobotics.example/careers/search", redirect("https://www.examplerobotics.example/careers/search/"));
    on("https://www.examplerobotics.example/careers/search/", html(`<a href="${OWN}">Jobs</a>`));
    expect((await run({ company: SITE })).board.url).toBe(OWN);
  });

  // ── Boards on a regional host: another board with the same token may exist on the one that is read ──

  const REGIONAL = [
    "https://job-boards.eu.greenhouse.io/examplerobotics", "https://boards.eu.greenhouse.io/examplerobotics", "https://job-boards.eu.greenhouse.io/examplerobotics/jobs/4012345",
    "https://boards.eu.greenhouse.io/embed/job_board?for=examplerobotics", "https://boards.eu.greenhouse.io/embed/job_board/js?for=examplerobotics", "https://boards-api.eu.greenhouse.io/v1/boards/examplerobotics/jobs",
    "https://job-boards.anz.greenhouse.io/examplerobotics",
  ];
  it.each(REGIONAL)("never reads %s as the board of that name elsewhere", async (address) => {
    for (const jobs of [[], [ghJob("Robot Engineer", "Berlin")]]) {
      ownBoard(jobs);
      expect((await refused(address)).message).toContain("This board is on Greenhouse's EU or another regional service, which this tool does not read");
      expect(asked).toEqual([]);
      for (const page of [`<a href="${address}">Careers</a>`, `<script src="${address}"></script>`, `<script>{"u":"${address.replaceAll("/", String.raw`\/`)}"}</script>`, `<a href="/go?u=${encodeURIComponent(address)}">Careers</a>`]) {
        site({ "": page });
        expect((await refused()).message).toContain("examplerobotics.example leads to a job board on Greenhouse's EU or another regional service");
      }
      site({ "": `<a href="/careers">Careers</a>` }); on(`${SITE}/careers`, redirect(address));
      expect((await refused()).message).toContain("regional service");
      expect(boardsAsked()).toEqual([]);
      asked = [];
    }
  });

  it.each([
    "https://jobs.eu.ashbyhq.com/acme", "https://eu.jobs.ashbyhq.com/acme", "https://api.eu.ashbyhq.com/posting-api/job-board/acme", "https://jobs.ashbyhq.com:8443/acme", "https://jobs.ashbyhq.com.example.net/acme", "https://jobs-ashbyhq.com/acme",
    "https://acme.eu.recruitee.com/", "https://eu.acme.recruitee.com/", "https://acme.recruitee.com:8443/", "https://acme.recruitee.com.example.net/", "https://acme.recruitee.eu/",
    "https://eu.boards.greenhouse.io/acme", "https://boards.greenhouse.io:8443/acme", "https://boards.greenhouse.com/acme", "https://boards.cdn.greenhouse.io/acme", "https://acme.greenhouse.io/acme", "https://careers.acme.example/boards.greenhouse.io/acme",
  ])("is no board of the three systems by its token alone: %s", async (address) => {
    withAcme(); for (const token of ["eu", "acme"]) on(RECRUITEE(token), json({ offers: [] }));
    expect(parseBoardAddress(address)).toBeNull();
    expect(boardsInSource(`<a href="${address}">`)).toEqual([]);
    await failure({ company: address });
    expect(boardsAsked()).toEqual([]);
  });

  it("does not take an image host of Greenhouse for a regional board", async () => {
    site({ "": `<img src="https://recruiting.cdn.greenhouse.io/logo.png"><img src="https://boards.cdn.greenhouse.io/x.png">` });
    expect((await refused()).message).toContain("does not lead to one on");
  });

  // "Without case, spaces, accents, punctuation and legal form": the manifest's sentence, row by row.
  it.each([["disney.com", "Disney+"], ["nestle.com", "Nestlé S.A."], ["tmobile.com", "T-Mobile"], ["hm.com", "H.M."], ["examplerobotics.com", "EXAMPLE robotics, Inc."]])("%s matches a board of %s", async (host, name) => {
    on(`https://${host}`, html(`<a href="https://boards.greenhouse.io/x1">Careers</a>`));
    on(GREENHOUSE("x1"), json(ghBoard({ Engineering: [ghJob("Engineer", "Berlin", { company_name: name })] })));
    expect((await run({ company: host })).company).toBe(name);
  });

  it("reads the makers' own websites like any company's", async () => {
    on("https://www.greenhouse.io/careers", html(`<a href="https://boards.greenhouse.io/greenhouse">Jobs</a>`));
    on(GREENHOUSE("greenhouse"), json(ghBoard({ Engineering: [ghJob("Engineer", "Berlin", { company_name: "Greenhouse" })] })));
    expect((await run({ company: "https://www.greenhouse.io/careers" })).company).toBe("Greenhouse");
  });

  // ── Time ──

  it("leaves out links too long to be one, and boards past the five hundredth", async () => {
    site({ "": `<a href="/careers/${"x".repeat(2_000)}">Careers</a>` });
    await refused();
    expect(pagesAsked().some((url) => url.length > 2_000)).toBe(false);
    expect(boardsInSource(`https%3A%2F%2F${"x.".repeat(1_000)}%2F%2Fjobs.ashbyhq.com%2Facme`)).toEqual([]);
    expect(boardsInSource(Array.from({ length: 900 }, (_, i) => `https://jobs.ashbyhq.com/c${i} `).join(""))).toHaveLength(500);
  });

  const MB = 1024 * 1024;
  /** Processor time, so that a busy machine does not count against the tool. */
  const secondsUsed = (before: NodeJS.CpuUsage) => { const { user, system } = process.cpuUsage(before); return (user + system) / 1_000_000; };
  it.each([
    ["a host of 14 MB", `<a href="https://${"a.".repeat(7 * MB)}com/">Jobs</a>`],
    ["a host label of 14 MB", `<a href="https://${"a".repeat(14 * MB)}.recruitee.com/">Jobs</a>`],
    ["a path of 14 MB", `<a href="https://examplerobotics.example/${"a/".repeat(7 * MB)}">Jobs</a>`],
    ["an encoded address of 14 MB", `<a href="/go?u=https%3A%2F%2F${"a.".repeat(7 * MB)}">Jobs</a>`],
    ["a link text of 14 MB", `<a href="/careers">${"all open ".repeat(1.5 * MB)}</a>`],
    ["hundreds of thousands of links", `<a href="/jobs/1">Jobs</a>`.repeat(450_000)],
    ["hundreds of thousands of boards", Array.from({ length: 250_000 }, (_, i) => `<a href="https://jobs.ashbyhq.com/c${i}">Jobs</a>`).join("")],
  ])("gives up on a page that is too large to read, in no time: %s", async (_name, body) => {
    site({ "": `<a href="/careers">Careers</a>`, "/careers": body });
    const before = process.cpuUsage();
    const err = await failure({ company: SITE });
    expect(secondsUsed(before)).toBeLessThan(3);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err.message).toContain("8.0MB or less");
  });

  it.each([
    ["a long host", (size: number) => `<a href="https://${"a.".repeat(size / 2)}com/">Jobs</a>`],
    ["a long host label", (size: number) => `<a href="https://${"a".repeat(size)}.recruitee.com/">Jobs</a>`],
    ["a long path", (size: number) => `<a href="https://examplerobotics.example/${"a/".repeat(size / 2)}">Jobs</a>`],
    ["a long encoded address", (size: number) => `<a href="/go?u=https%3A%2F%2F${"a.".repeat(size / 2)}">Jobs</a>`],
    ["a long link text", (size: number) => `<a href="/other">${"all open ".repeat(size / 9)}</a>`],
    ["many links", (size: number) => `<a href="/jobs/1">Jobs</a>`.repeat(size / 29)],
    ["many boards", (size: number) => Array.from({ length: size / 60 }, (_, i) => `<a href="https://jobs.ashbyhq.com/c${i}">Jobs</a>`).join("")],
    ["one board's many jobs", (size: number) => Array.from({ length: size / 65 }, (_, i) => `<a href="https://jobs.ashbyhq.com/acme/${i}">Jobs</a>`).join("")],
    ["many slashes", (size: number) => "//".repeat(size / 2)],
  ])("finds the board on a page as large as is read, soon: %s", async (_name, body) => {
    const own = SCRIPT("examplerobotics");
    site({ "": `${_name === "many boards" ? own : ""}${body(MAX_CAREERS_PAGE_BYTES - 1000)}${own}` }); ownBoard();
    const before = process.cpuUsage();
    expect((await run({ company: SITE })).board.url).toBe(OWN);
    expect(secondsUsed(before)).toBeLessThan(3);
  });

  it("never follows a careers link to another site", async () => {
    site({ "": `<a href="https://example.org/careers">Careers</a>` });
    await refused();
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
    expect(err.message).toContain("example.com leads to a job board on Lever, which this tool does not read");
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
