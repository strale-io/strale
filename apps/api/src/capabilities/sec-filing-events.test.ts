import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { _resetSecTickerMapCacheForTests } from "../lib/sec-ticker-map.js";
import "./sec-filing-events.js";

const exec = getDirectExecutor("sec-filing-events")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const TICKERS_PAYLOAD = {
  "0": { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." },
};

const SUBMISSIONS_PAYLOAD = {
  name: "Apple Inc.",
  tickers: ["AAPL"],
  exchanges: ["Nasdaq"],
  sic: "3571",
  sicDescription: "ELECTRONIC COMPUTERS",
  stateOfIncorporation: "CA",
  filings: {
    recent: {
      form: ["10-Q", "8-K", "8-K"],
      filingDate: ["2026-11-01", "2026-10-30", "2026-09-10"],
      accessionNumber: ["0000320193-26-000100", "0000320193-26-000090", "0000320193-26-000080"],
      primaryDocument: ["aapl-10q.htm", "aapl-8k-1.htm", "aapl-8k-2.htm"],
      items: ["", "2.02, 9.01", "5.02"],
    },
  },
};

describe("sec-filing-events", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    _resetSecTickerMapCacheForTests();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    _resetSecTickerMapCacheForTests();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty input before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/Provide 'company_name', 'ticker', or 'cik'/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resolves ticker to padded CIK, filters to 8-K filings, and categorizes items", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("company_tickers.json")) return ok(TICKERS_PAYLOAD);
      if (String(url).includes("CIK0000320193.json")) return ok(SUBMISSIONS_PAYLOAD);
      return new Response("Not Found", { status: 404 });
    });

    const { output, provenance } = await exec({ ticker: "AAPL", max_events: 5 });

    expect(output.company_name).toBe("Apple Inc.");
    expect(output.cik).toBe("0000320193");
    expect(output.total_filings_available).toBe(2);
    expect(output.events_returned).toBe(2);
    const events = output.events as Array<Record<string, unknown>>;
    expect(events[0].event_categories).toEqual(["financial_results"]);
    expect(events[0].filing_url).toBe(
      "https://www.sec.gov/Archives/edgar/data/0000320193/000032019326000090/aapl-8k-1.htm",
    );
    expect(events[1].event_categories).toEqual(["leadership_change"]);
    expect(provenance.source).toBe("SEC EDGAR (data.sec.gov)");
  });

  it("throws when ticker is not found in SEC map and surfaces EDGAR HTTP errors", async () => {
    fetchMock.mockResolvedValueOnce(ok(TICKERS_PAYLOAD));
    await expect(exec({ ticker: "ZZZZZ" })).rejects.toThrow(/No SEC filings found for "ZZZZZ"/);

    fetchMock.mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ cik: "320193" })).rejects.toThrow(/SEC EDGAR returned HTTP 503/);
  });
});
