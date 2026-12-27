/**
 * A search by name that asks its source for one hit has decided, before seeing
 * anything else, that the first hit is the company asked for. Ask for a page and
 * choose (`pickByName`, lib/company-name-match.ts), or refuse.
 *
 * ALLOWED holds the requests for one record that are not a choice by name (and
 * one known fault with its own fix), with the number of them in each file and
 * why. It sees only a literal 1 in the request; taking `[0]` of a page is not
 * checked here.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));

const ONE_HIT =
  /(?:\b(?:items_per_page|per_page|pageSize|page_size|resultsSize|maxResults|max_results|limit|size|rows|top)|\$top|page(?:\[|%5B)size(?:\]|%5D))["']?\s*(?:=|%3D|:\s*["']?|(?<=["']),\s*["']?)1(?![\w.])/g;

const ALLOWED: Record<string, { count: number; why: string }> = {
  "entity-resolve.ts": { count: 1, why: "ISINs of a known LEI; only the total is read" },
  "finnish-company-data.ts": { count: 1, why: "by Business ID" },
  "greek-company-data.ts": { count: 1, why: "by tax number (AFM)" },
  "irish-company-data.ts": { count: 1, why: "exact filter on the CRO number" },
  "latvian-company-data.ts": { count: 1, why: "exact filter on the registration code" },
  "singapore-company-data.ts": { count: 1, why: "exact filter on the UEN, and the record is checked against it" },
  "slovenian-company-data.ts": { count: 1, why: "exact filter on the registration number" },
  "uk-companies-house-officers.ts": { count: 1, why: "a real fault, fixed by draft #1365: drop this line when that merges" },
  "uk-planning-constraints-check.ts": { count: 1, why: "a council's record count; the one record only confirms the count" },
  "lib/geoapify.ts": { count: 1, why: "geocoding an address: a place, not a company, and Geoapify ranks by match" },
};

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [join(dir, e.name)] : [],
  );

const count = (source: string) => source.match(ONE_HIT)?.length ?? 0;

describe("a search by name asks for more than one hit", () => {
  it.each([
    "?q=x&items_per_page=1`",
    "?q=x&limit=1&a=b",
    "?name=x&size=1",
    "?q=x&rows=1\"",
    "?filter=x&page[size]=1`",
    "?filter=x&page%5Bsize%5D=1",
    "?$top=1",
    "new URLSearchParams({ q: name, limit: \"1\" })",
    "{ q: name, rows: 1 }",
    'params.set("limit", "1")',
    "{ \"page[size]\": \"1\" }",
  ])("sees %s", (request) => expect(count(request)).toBe(1));

  it.each(["&limit=10", "{ limit: 100 }", "size=1.5", "OMP_THREAD_LIMIT=1", "page[size]=15"])("passes %s", (request) =>
    expect(count(request)).toBe(0),
  );

  it("has no one-hit request outside the listed ones", () => {
    const found = Object.fromEntries(
      sources(HERE)
        .map((file) => [relative(HERE, file).replaceAll("\\", "/"), count(readFileSync(file, "utf8"))] as const)
        .filter(([, n]) => n > 0)
        .sort(),
    );
    const allowed = Object.fromEntries(Object.entries(ALLOWED).map(([file, a]) => [file, a.count]).sort());
    expect(found, "Ask for a page of hits and choose by name; list a request here only if it is by an identifier.").toEqual(allowed);
  });
});
