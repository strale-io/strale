/**
 * The register keeps disqualified companies and people at two different
 * addresses (/disqualified-officers/corporate/{id} and .../natural/{id}), and
 * answers 404 when an id is asked for at the wrong one. Every lookup used to ask
 * the person address, so a disqualified company was answered "no
 * disqualification record".
 *
 * The register is stubbed: any address it does not hold answers 404.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./uk-disqualified-director-check.js";

const BASE = "https://api.company-information.service.gov.uk";
const COMPANY = "/disqualified-officers/corporate/CompanyId1";
const PERSON = "/disqualified-officers/natural/PersonId1";

const companyRecord = {
  name: "EXAMPLE HOLDINGS LIMITED",
  disqualifications: [{ case_identifier: "CASE-1", disqualified_from: "2020-01-01" }],
};
const personRecord = {
  forename: "Sample",
  surname: "Person",
  disqualifications: [{ case_identifier: "CASE-2" }],
};

describe("uk-disqualified-director-check — companies and people", () => {
  let asked: string[];
  let register: Record<string, { status?: number; body?: unknown }>;
  let originalKey: string | undefined;

  beforeEach(() => {
    originalKey = process.env.COMPANIES_HOUSE_API_KEY;
    process.env.COMPANIES_HOUSE_API_KEY = "test-key";
    asked = [];
    register = { [COMPANY]: { body: companyRecord }, [PERSON]: { body: personRecord } };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const path = url.slice(BASE.length);
      asked.push(path);
      const hit = register[path.split("?")[0]];
      return hit
        ? new Response(JSON.stringify(hit.body ?? {}), { status: hit.status ?? 200 })
        : new Response("", { status: 404 });
    }));
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.COMPANIES_HOUSE_API_KEY;
    else process.env.COMPANIES_HOUSE_API_KEY = originalKey;
    vi.unstubAllGlobals();
  });

  const run = async (input: Record<string, unknown>) =>
    (await getDirectExecutor("uk-disqualified-director-check")!(input)).output as any;

  it("finds a company picked from the search results, at the company address only", async () => {
    register["/search/disqualified-officers"] = {
      body: { items: [{ title: "EXAMPLE HOLDINGS LIMITED", links: { self: COMPANY } }] },
    };
    const search = await run({ name: "Example Holdings" });
    asked.length = 0;

    const detail = await run({ officer_id: search.candidates[0].officer_id });

    expect(detail).toMatchObject({
      found: true,
      officer_id: search.candidates[0].officer_id,
      name: "EXAMPLE HOLDINGS LIMITED",
      disqualification_count: 1,
    });
    expect(asked).toEqual([COMPANY]);
  });

  it("finds a person picked from the search results, at the person address only", async () => {
    register["/search/disqualified-officers"] = {
      body: { items: [{ title: "Sample PERSON", links: { self: PERSON } }] },
    };
    const search = await run({ name: "Sample Person" });
    asked.length = 0;

    const detail = await run({ officer_id: search.candidates[0].officer_id });

    expect(search.candidates[0].officer_id).toBe("PersonId1");
    expect(detail).toMatchObject({ found: true, officer_id: "PersonId1", name: "Sample Person" });
    expect(asked).toEqual([PERSON]);
  });

  it("tries the company address when a bare id is not at the person address", async () => {
    const detail = await run({ officer_id: "CompanyId1" });

    expect(detail).toMatchObject({ found: true, officer_id: "corporate/CompanyId1", name: "EXAMPLE HOLDINGS LIMITED" });
    expect(asked).toEqual(["/disqualified-officers/natural/CompanyId1", COMPANY]);
  });

  it("accepts the register's own link to a company", async () => {
    const detail = await run({ officer_id: COMPANY });

    expect(detail).toMatchObject({ found: true, officer_id: "corporate/CompanyId1" });
    expect(asked).toEqual([COMPANY]);
  });

  it("says no record for a bare id only after both addresses said so", async () => {
    const detail = await run({ officer_id: "Nobody" });

    expect(detail).toMatchObject({ found: false, officer_id: "Nobody" });
    expect(asked).toEqual(["/disqualified-officers/natural/Nobody", "/disqualified-officers/corporate/Nobody"]);
  });

  it("fails, rather than saying no record, when the company address cannot be read", async () => {
    register[COMPANY] = { status: 500 };

    await expect(run({ officer_id: "CompanyId1" })).rejects.toThrow(/HTTP 500/);
  });

  it("takes one 404 as the answer when the id says which kind it is", async () => {
    const detail = await run({ officer_id: "corporate/Nobody" });

    expect(detail).toMatchObject({ found: false, officer_id: "corporate/Nobody" });
    expect(asked).toEqual(["/disqualified-officers/corporate/Nobody"]);
  });
});
