import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./uk-gazette-notice-search.js";

const exec = getDirectExecutor("uk-gazette-notice-search")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("uk-gazette-notice-search", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects missing/short query and malformed date_from/date_to before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'query' is required/);
    await expect(exec({ query: "A" })).rejects.toThrow(/'query' is required/);
    await expect(exec({ query: "Acme", date_from: "2026/01/01" })).rejects.toThrow(/'date_from' must be an ISO date/);
    await expect(exec({ query: "Acme", date_to: "bad-date" })).rejects.toThrow(/'date_to' must be an ISO date/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queries The Gazette API, strips HTML, extracts company number, and handles single-object entries", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        "f:total": "1",
        entry: {
          id: "https://www.thegazette.co.uk/id/notice/4567890",
          title: "ACME WIDGETS LTD",
          published: "2026-05-01T00:00:00Z",
          category: { "@term": "Appointment of Liquidators" },
          "f:notice-code": "2443",
          content: "<p>ACME &amp; CO LTD (Company Number: 12345678) &nbsp;— winding up.</p>",
        },
      }),
    );

    const { output, provenance } = await exec({
      query: "ACME",
      date_from: "2026-01-01",
      date_to: "2026-12-31",
      limit: 100,
    });

    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("text=ACME");
    expect(url).toContain("results-page-size=50");
    expect(url).toContain("start-publish-date=2026-01-01");
    expect(url).toContain("end-publish-date=2026-12-31");
    expect(output.total_matches).toBe(1);
    expect(output.returned_count).toBe(1);
    const notice = (output.notices as Array<Record<string, unknown>>)[0];
    expect(notice.notice_id).toBe("4567890");
    expect(notice.company_number).toBe("12345678");
    expect(notice.summary).toBe("ACME & CO LTD (Company Number: 12345678) — winding up.");
    expect(notice.url).toBe("https://www.thegazette.co.uk/notice/4567890");
    expect(provenance.source).toBe("thegazette.co.uk");
  });

  it("surfaces Gazette upstream HTTP errors cleanly", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ query: "ACME" })).rejects.toThrow(/The Gazette API returned HTTP 503/);
  });
});
