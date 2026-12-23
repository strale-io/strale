import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { resolveWorkPath, shortId, normalizeWork } from "./citation-graph.js";

const exec = getDirectExecutor("citation-graph")!;

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

const WORK = {
  id: "https://openalex.org/W2159974629",
  doi: "https://doi.org/10.1038/nature12373",
  title: "Nanometre-scale thermometry in a living cell",
  publication_year: 2013,
  cited_by_count: 1989,
  referenced_works: ["https://openalex.org/W1557405337", "https://openalex.org/W1963514592"],
  type: "article",
  authorships: [{ author: { display_name: "Georg Kucsko" } }],
  primary_location: { source: { display_name: "Nature" } },
  best_oa_location: { pdf_url: "https://www.nature.com/articles/nature12373.pdf" },
};

describe("citation-graph", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it("resolves every accepted identifier namespace", () => {
    expect(resolveWorkPath("W2159974629")).toBe("W2159974629");
    expect(resolveWorkPath("w2159974629")).toBe("W2159974629");
    expect(resolveWorkPath("10.1038/nature12373")).toBe("doi:10.1038/nature12373");
    expect(resolveWorkPath("https://doi.org/10.1038/nature12373")).toBe("doi:10.1038/nature12373");
    // arXiv has no OpenAlex namespace; it routes via the registered DataCite DOI.
    expect(resolveWorkPath("2209.15001")).toBe("doi:10.48550/arXiv.2209.15001");
    expect(resolveWorkPath("arXiv:2209.15001v3")).toBe("doi:10.48550/arXiv.2209.15001");
    expect(resolveWorkPath("33244136")).toBe("pmid:33244136");
    expect(resolveWorkPath("???")).toBeNull();
  });

  it("extracts the bare work id from an OpenAlex URL", () => {
    expect(shortId("https://openalex.org/W2159974629")).toBe("W2159974629");
    expect(shortId("https://openalex.org/A123")).toBeNull();
    expect(shortId(undefined)).toBeNull();
  });

  it("strips the doi.org prefix and leaves author names out", () => {
    const n = normalizeWork(WORK)!;
    expect(n.doi).toBe("10.1038/nature12373");
    expect(n.venue).toBe("Nature");
    expect(n).not.toHaveProperty("authors");
    expect(JSON.stringify(n)).not.toContain("Kucsko");
    expect(normalizeWork(null)).toBeNull();
  });

  it("refuses an unrecognised identifier and an unknown direction", async () => {
    await expect(exec({ paper_id: "???" })).rejects.toThrow(/'paper_id' must be a DOI, arXiv id/);
    await expect(exec({ paper_id: "10.1038/nature12373", direction: "sideways" })).rejects.toThrow(/'direction' must be one of/);
    await expect(exec({})).rejects.toThrow(/'paper_id' must be a DOI/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("[success] returns both edges and reports the two citation totals separately", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("filter=cites:")) {
        return ok({ meta: { count: 1990 }, results: [{ id: "https://openalex.org/W3037447387", title: "Quantum sensing", cited_by_count: 4067 }] });
      }
      if (url.includes("filter=openalex_id:")) {
        return ok({ meta: { count: 2 }, results: [{ id: "https://openalex.org/W1557405337", title: "Quantum correlation" }] });
      }
      return ok(WORK);
    });

    const { output } = await exec({ paper_id: "10.1038/nature12373", limit: 5 });
    expect(output.resolved_id).toBe("W2159974629");
    expect(output.citation_count).toBe(1989);
    expect(output.citing_works_total).toBe(1990);
    expect(output.reference_count).toBe(2);
    expect((output.citations as unknown[]).length).toBe(1);
    expect((output.references as unknown[]).length).toBe(1);
    expect(output.citations_unavailable).toBe(false);
    expect(output.references_unavailable).toBe(false);
    expect(output.paper).toEqual({
      openalex_id: "W2159974629", title: "Nanometre-scale thermometry in a living cell", year: 2013,
      venue: "Nature", citation_count: 1989, doi: "10.1038/nature12373", type: "article",
      url: "https://openalex.org/W2159974629",
    });
    expect(output.citations).toMatchObject([{ openalex_id: "W3037447387", title: "Quantum sensing", citation_count: 4067 }]);
  });

  it("honours direction=references and issues no citations query", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("filter=openalex_id:") ? ok({ results: [{ id: "https://openalex.org/W1557405337" }] }) : ok(WORK));
    const { output } = await exec({ paper_id: "W2159974629", direction: "references" });
    expect(fetchMock.mock.calls.every((c) => !String(c[0]).includes("filter=cites:"))).toBe(true);
    expect(output.citations).toEqual([]);
  });

  it("[not-found] refuses an identifier OpenAlex has no record for", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 404 }));
    await expect(exec({ paper_id: "10.1038/nope" })).rejects.toThrow(/'paper_id' must be a work OpenAlex has a record for/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([[500, /OpenAlex.*500/], [429, /OpenAlex.*rate/]])("[upstream-failure] fails without an answer when the lookup returns HTTP %s", async (status, message) => {
    fetchMock.mockImplementation(async () => new Response("{}", { status: status as number }));
    await expect(exec({ paper_id: "10.1038/nature12373" })).rejects.toThrow(message as RegExp);
  });

  // A failed edge query must be distinguishable from a work that genuinely
  // has no edges, or a caller reads "0 citations" from an outage.
  it.each([
    ["cites:", true, false],
    ["openalex_id:", false, true],
  ])("flags an edge as unavailable when only its query (%s) fails", async (failing, citationsGone, referencesGone) => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes(`filter=${failing}`)) return new Response("{}", { status: 500 });
      if (url.includes("filter=")) return ok({ meta: { count: 1 }, results: [{ id: "https://openalex.org/W3037447387" }] });
      return ok(WORK);
    });
    const { output } = await exec({ paper_id: "W2159974629" });
    expect(output.citations_unavailable).toBe(citationsGone);
    expect(output.references_unavailable).toBe(referencesGone);
    expect((output.citations as unknown[]).length).toBe(citationsGone ? 0 : 1);
    expect((output.references as unknown[]).length).toBe(referencesGone ? 0 : 1);
    expect(output.citation_count).toBe(1989);
  });

  // The free lookup still works when the day's budget is spent, so without
  // this the caller would pay for a paper with no edges at all.
  it.each([
    ["both", 429, "citations or references"], ["citations", 429, "citations"], ["references", 500, "references"],
  ])("[upstream-failure] fails when every requested edge fails (direction %s, HTTP %s)", async (direction, status, lists) => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("filter=") ? new Response("{}", { status }) : ok(WORK));
    await expect(exec({ paper_id: "W2159974629", direction })).rejects.toThrow(
      `Upstream unavailable: OpenAlex: it gave no list of ${lists} for this paper; retry later.`);
  });

  // A reply that is not a list is a failed list, never an empty one.
  it.each([
    ["no results array", "{}"], ["an error object", JSON.stringify({ error: "budget", message: "spent" })],
    ["results that are not a list", JSON.stringify({ results: null })], ["a page instead of JSON", "<html></html>"], ["null", "null"],
  ])("[upstream-failure] treats HTTP 200 with %s as a failed list", async (_label, body) => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("filter=cites:")) return new Response(body, { status: 200 });
      return url.includes("filter=") ? ok({ results: [{ id: "https://openalex.org/W1557405337" }] }) : ok(WORK);
    });
    const { output } = await exec({ paper_id: "W2159974629" });
    expect(output).toMatchObject({ citations: [], citations_unavailable: true, citing_works_total: null, references_unavailable: false });
    await expect(exec({ paper_id: "W2159974629", direction: "citations" })).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it("flags references as unavailable when the paper lists some but none has a usable id", async () => {
    fetchMock.mockImplementation(async (url: string) => url.includes("filter=cites:")
      ? ok({ meta: { count: 1 }, results: [{ id: "https://openalex.org/W3037447387" }] })
      : ok({ ...WORK, referenced_works: ["https://openalex.org/A1", "nonsense"] }));
    const { output } = await exec({ paper_id: "W2159974629" });
    expect(output).toMatchObject({ references: [], references_unavailable: true, reference_count: 2, citations_unavailable: false });
    await expect(exec({ paper_id: "W2159974629", direction: "references" })).rejects.toThrow(/no list of references/);
  });

  it("flags references as unavailable when OpenAlex returns no work for the listed ids", async () => {
    fetchMock.mockImplementation(async (url: string) => url.includes("filter=cites:")
      ? ok({ meta: { count: 0 }, results: [] }) : url.includes("filter=") ? ok({ results: [] }) : ok(WORK));
    const { output } = await exec({ paper_id: "W2159974629" });
    expect(output).toMatchObject({ references: [], references_unavailable: true, reference_count: 2, citations: [], citations_unavailable: false });
  });

  it("says how many references it asked for and how many arrived", async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `https://openalex.org/W100${i + 10}`);
    fetchMock.mockImplementation(async (url: string) => url.includes("filter=")
      ? ok({ results: ids.slice(0, 3).map((id) => ({ id })) }) : ok({ ...WORK, referenced_works: ids }));
    const { output } = await exec({ paper_id: "W2159974629", direction: "references", limit: 10 });
    expect(output.references).toHaveLength(3);
    expect(output).toMatchObject({ reference_count: 12, references_requested: 10, references_returned: 3, references_unavailable: false });
    const citationsOnly = await exec({ paper_id: "W2159974629", direction: "citations" });
    expect(citationsOnly.output).toMatchObject({ references_requested: 0, references_returned: 0 });
  });

  it("answers for a work that lists no references", async () => {
    fetchMock.mockImplementation(async () => ok({ ...WORK, referenced_works: [] }));
    const { output } = await exec({ paper_id: "W2159974629", direction: "references" });
    expect(output).toMatchObject({ references: [], references_unavailable: false, reference_count: 0 });
  });
});
