import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { resetTickerCacheForTests } from "./sec-edgar-filings.js";
import { CapabilityRefusalError, isCapabilityRefusal } from "../lib/capability-refusal.js";

// company_name and since_date inputs (2026-12-21): the SEC EDGAR rebuild of the
// withdrawn us-sec-filings-extended tool. Names resolve only through EDGAR's own
// company_tickers.json; there is no full-text search and no HTML anywhere.
const exec = getDirectExecutor("sec-edgar-filings")!;

const TICKERS = {
  "0": { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." },
  "1": { cik_str: 1652044, ticker: "GOOGL", title: "Alphabet Inc." },
  "2": { cik_str: 1652044, ticker: "GOOG", title: "Alphabet Inc." },
  "3": { cik_str: 70858, ticker: "BAC", title: "BANK OF AMERICA CORP /DE/" },
  "4": { cik_str: 863064, ticker: "RIO", title: "RIO TINTO PLC" },
  "5": { cik_str: 887028, ticker: "RTNTF", title: "RIO TINTO LTD" },
  "6": { cik_str: 737758, ticker: "TTC", title: "TORO CO" },
  "7": { cik_str: 1941131, ticker: "TORO", title: "TORO CORP." },
  "8": { cik_str: 1001, ticker: "ACMA", title: "ACME CORP /DE/" },
  "9": { cik_str: 1002, ticker: "ACMB", title: "ACME CORP /NV/" },
  "10": { cik_str: 1003, ticker: "ACMC", title: "Acme Inc" },
  "11": { cik_str: 1004, ticker: "ACMD", title: "ACME CO" },
  "12": { cik_str: 1005, ticker: "ACME", title: "ACME LTD" },
  "13": { cik_str: 1006, ticker: "ACMF", title: "Acme Corporation" },
  "14": { cik_str: 21344, ticker: "KO", title: "COCA COLA CO" },
  "15": { cik_str: 1018724, ticker: "AMZN", title: "AMAZON COM INC" },
  "16": { cik_str: 895421, ticker: "MS", title: "MORGAN STANLEY" },
};

const SUBMISSIONS = {
  cik: "0000320193", name: "Apple Inc.", tickers: ["AAPL"], exchanges: ["Nasdaq"],
  filings: { recent: {
    accessionNumber: ["0000320193-25-000079", "0000320193-25-000070", "0000320193-25-000060", "0000320193-25-000050"],
    filingDate: ["2025-10-31", "2025-08-01", "2025-07-15", "2025-05-02"],
    reportDate: ["2025-09-27", "2025-06-28", "", "2025-03-29"],
    form: ["10-K", "10-Q", "8-K", "10-Q"],
    primaryDocument: ["aapl-20250927.htm", "aapl-20250628.htm", "aapl-8k.htm", "aapl-20250329.htm"],
    primaryDocDescription: ["10-K", "10-Q", "8-K", "10-Q"],
    items: ["", "", "2.02,9.01", ""],
  } },
};

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

async function refusalOf(p: Promise<unknown>): Promise<CapabilityRefusalError> {
  try { await p; } catch (err) {
    expect(isCapabilityRefusal(err)).toBe(true);
    return err as CapabilityRefusalError;
  }
  throw new Error("expected a refusal");
}

describe("sec-edgar-filings — company_name and since_date", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); resetTickerCacheForTests(); });
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it("resolves an exact, case-insensitive company title to its CIK through company_tickers.json only", async () => {
    fetchMock.mockResolvedValueOnce(json(TICKERS)).mockResolvedValueOnce(json(SUBMISSIONS));
    const r = await exec({ company_name: "  apple INC. ", limit: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://www.sec.gov/files/company_tickers.json");
    expect(String(fetchMock.mock.calls[1][0])).toBe("https://data.sec.gov/submissions/CIK0000320193.json");
    for (const [, init] of fetchMock.mock.calls) {
      expect(((init as RequestInit).headers as Record<string, string>)["User-Agent"]).toMatch(/Strale\/1\.0 \(support@strale\.io\)/);
      expect((init as RequestInit).signal).toBeInstanceOf(AbortSignal);
    }
    expect(r.output.cik).toBe(320193);
    expect(r.output.ticker).toBe("AAPL");
    expect(r.output.matched_by).toBe("company_name");
    expect(r.output.name_match).toBe("exact");
    expect(r.output.returned).toBe(2);
  });

  it("an exact title wins over a wider normalised match (TORO CO, not TORO CORP.)", async () => {
    fetchMock.mockResolvedValueOnce(json(TICKERS)).mockResolvedValueOnce(json(SUBMISSIONS));
    await exec({ company_name: "Toro Co" });
    expect(String(fetchMock.mock.calls[1][0])).toBe("https://data.sec.gov/submissions/CIK0000737758.json");
  });

  it("falls back to a normalised match: punctuation, legal suffixes, a leading 'the' and SEC's /DE/ annotation are ignored", async () => {
    fetchMock.mockImplementation(async () => json(SUBMISSIONS));
    fetchMock.mockResolvedValueOnce(json(TICKERS));
    const cases: Array<[string, string]> = [
      ["Bank of America", "0000070858"],
      ["The Coca-Cola Company", "0000021344"],
      ["Amazon.com, Inc.", "0001018724"],
      ["Apple", "0000320193"],
      ["alphabet", "0001652044"], // two tickers, one CIK: not ambiguous
    ];
    for (const [name, cik] of cases) {
      const r = await exec({ company_name: name, limit: 1 });
      expect(String(fetchMock.mock.calls.at(-1)![0])).toBe(`https://data.sec.gov/submissions/CIK${cik}.json`);
      expect(r.output.matched_by).toBe("company_name");
      expect(r.output.name_match).toBe("close");
    }
    // The ticker index is fetched once and cached, as on the ticker path.
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith("company_tickers.json"))).toHaveLength(1);
  });

  it("drops only one trailing legal form, so a separate unlisted filer never resolves to its listed parent", async () => {
    // "Morgan Stanley & Co. LLC" is the broker-dealer, a different SEC filer with
    // no ticker; stripping every suffix would hand back MORGAN STANLEY's filings.
    fetchMock.mockResolvedValueOnce(json(TICKERS));
    const err = await refusalOf(exec({ company_name: "Morgan Stanley & Co. LLC" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(err.message).toMatch(/^No confident /);
  });

  it("name_match is null on the ticker and cik paths", async () => {
    fetchMock.mockResolvedValueOnce(json(TICKERS)).mockResolvedValueOnce(json(SUBMISSIONS));
    const r = await exec({ ticker: "AAPL", limit: 1 });
    expect(r.output.matched_by).toBe("ticker");
    expect(r.output.name_match).toBeNull();
  });

  it("a name matching several companies is refused with the candidates as data, never a guess", async () => {
    fetchMock.mockResolvedValueOnce(json(TICKERS));
    const err = await refusalOf(exec({ company_name: "Rio Tinto" }));
    expect(fetchMock).toHaveBeenCalledTimes(1); // no submissions call
    expect(err.message).toMatch(/^Ambiguous /);
    expect(err.message).toContain("RIO TINTO PLC");
    expect(err.details?.field).toBe("cik");
    expect(err.details?.candidates).toEqual([
      { name: "RIO TINTO PLC", id: "863064", id_field: "cik", match: "close", ticker: "RIO" },
      { name: "RIO TINTO LTD", id: "887028", id_field: "cik", match: "close", ticker: "RTNTF" },
    ]);
  });

  it("caps the candidate list at 5", async () => {
    fetchMock.mockResolvedValueOnce(json(TICKERS));
    const err = await refusalOf(exec({ company_name: "Acme" }));
    expect(err.message).toMatch(/6 distinct/);
    expect(err.details?.candidates).toHaveLength(5);
    for (const c of err.details!.candidates!) expect(c).toMatchObject({ id_field: "cik", ticker: expect.any(String) });
  });

  it("an unknown name is a clear not-found refusal that points to ticker or cik", async () => {
    fetchMock.mockResolvedValueOnce(json(TICKERS));
    const err = await refusalOf(exec({ company_name: "Stripe" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(err.message).toMatch(/^No confident SEC EDGAR company match for "Stripe"/);
    expect(err.details?.field).toBe("company_name");
    expect(err.details?.candidates).toBeUndefined();
  });

  it("refuses an empty or one-character company_name before any upstream call", async () => {
    await expect(exec({ company_name: "A" })).rejects.toThrow(/'company_name' must be/);
    await expect(exec({ company_name: 42 })).rejects.toThrow(/'company_name' must be/);
    await expect(exec({ company_name: "" })).rejects.toThrow(/'ticker' or 'cik' is required, or 'company_name'/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("since_date keeps only filings filed on or after that date, and composes with form_type and limit", async () => {
    fetchMock.mockImplementation(async () => json(SUBMISSIONS));
    const all = await exec({ cik: "320193", since_date: "2025-08-01" });
    expect((all.output.filings as Array<Record<string, unknown>>).map((f) => f.filing_date)).toEqual(["2025-10-31", "2025-08-01"]);
    expect(all.output.since_filter).toBe("2025-08-01");
    expect(all.output.recent_filings_available).toBe(4);

    const q = await exec({ cik: "320193", since_date: "2025-05-01", form_type: "10-Q", limit: 5 });
    expect((q.output.filings as Array<Record<string, unknown>>).map((f) => f.filing_date)).toEqual(["2025-08-01", "2025-05-02"]);

    const none = await exec({ cik: "320193", since_date: "2026-01-01" });
    expect(none.output.returned).toBe(0);
  });

  it("an invalid since_date is an input error raised before any upstream call", async () => {
    for (const bad of ["2025/08/01", "2025-02-30", "2025-13-01", "yesterday", "25-08-01", 20250801]) {
      const err = await refusalOf(exec({ ticker: "AAPL", since_date: bad }));
      expect(err.message).toMatch(/^'since_date' must be a date in YYYY-MM-DD format/);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ticker and cik paths are unchanged apart from the additive matched_by and since_filter fields", async () => {
    fetchMock.mockResolvedValueOnce(json(TICKERS)).mockResolvedValueOnce(json(SUBMISSIONS)).mockResolvedValueOnce(json(SUBMISSIONS));
    const byTicker = await exec({ ticker: "aapl", limit: 50 });
    expect(byTicker.output.matched_by).toBe("ticker");
    expect(byTicker.output.since_filter).toBeNull();
    expect(byTicker.output.returned).toBe(4);
    const byCik = await exec({ cik: 320193, company_name: "Something Else Entirely" });
    expect(byCik.output.matched_by).toBe("cik"); // an identifier wins over a name
    expect(String(fetchMock.mock.calls[2][0])).toBe("https://data.sec.gov/submissions/CIK0000320193.json");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
