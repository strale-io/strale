import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { FEAR_GREED_ATTRIBUTION } from "./fear-greed-index.js";

const exec = getDirectExecutor("fear-greed-index")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("fear-greed-index", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("fetches the latest index on empty input and includes required attribution", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        data: [{ value: "72", value_classification: "Greed", timestamp: "1734652800" }],
      }),
    );

    const { output, provenance } = await exec({});

    expect(String(fetchMock.mock.calls[0][0])).toBe("https://api.alternative.me/fng/?limit=1&format=json");
    expect(output.current_value).toBe(72);
    expect(output.classification).toBe("Greed");
    expect(output.timestamp).toBe(new Date(1734652800 * 1000).toISOString());
    expect(output.attribution).toBe(FEAR_GREED_ATTRIBUTION);
    expect(output.history).toBeUndefined();
    expect(provenance.source).toBe("alternative.me");
  });

  it("defaults bad or non-positive days to 1 and clamps days above 30 to 30", async () => {
    fetchMock.mockImplementation(async () =>
      ok({ data: [{ value: "50", value_classification: "Neutral", timestamp: "1734652800" }] }),
    );

    await exec({ days: -5 });
    expect(String(fetchMock.mock.calls[0][0])).toContain("limit=1");

    await exec({ days: "not-a-number" });
    expect(String(fetchMock.mock.calls[1][0])).toContain("limit=1");

    await exec({ days: 99 });
    expect(String(fetchMock.mock.calls[2][0])).toContain("limit=30");
  });

  it("computes history, average, and trend when days > 1", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        data: [
          { value: "75", value_classification: "Greed", timestamp: "1734652800" },
          { value: "60", value_classification: "Greed", timestamp: "1734566400" },
          { value: "45", value_classification: "Fear", timestamp: "1734480000" },
        ],
      }),
    );

    const { output } = await exec({ days: 3 });

    expect(output.current_value).toBe(75);
    expect(output.average).toBe(60);
    expect(output.trend).toBe("rising");
    expect(output.history).toHaveLength(3);
  });

  it("throws on empty upstream payload or HTTP errors", async () => {
    fetchMock.mockResolvedValueOnce(ok({ data: [] }));
    await expect(exec({})).rejects.toThrow(/No Fear & Greed data available/);

    fetchMock.mockResolvedValueOnce(new Response("Unavailable", { status: 503 }));
    await expect(exec({})).rejects.toThrow(/Alternative\.me API returned HTTP 503/);
  });
});
