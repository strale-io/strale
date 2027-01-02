import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./keyword-suggest.js";

const exec = getDirectExecutor("keyword-suggest")!;

describe("keyword-suggest", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or whitespace-only keyword before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'keyword' is required/);
    await expect(exec({ keyword: "   " })).rejects.toThrow(/'keyword' is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deduplicates suggestions across query variants and categorizes questions, comparisons, and long-tail", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const q = new URL(String(url)).searchParams.get("q") ?? "";
      if (q === "vitest") {
        return new Response(JSON.stringify(["vitest", ["vitest", "vitest config", "Vitest Config"]]), { status: 200 });
      }
      if (q === "how to vitest") {
        return new Response(
          JSON.stringify([q, ["how to mock fetch in vitest"]]),
          { status: 200 },
        );
      }
      if (q === "vitest vs") {
        return new Response(JSON.stringify([q, ["vitest vs jest performance"]]), { status: 200 });
      }
      return new Response(JSON.stringify([q, []]), { status: 200 });
    });

    const { output, provenance } = await exec({ keyword: "vitest", language: "SV", country: "SE" });

    expect(fetchMock).toHaveBeenCalledTimes(10);
    expect(String(fetchMock.mock.calls[0][0])).toContain("hl=sv&gl=se");
    expect(output.seed_keyword).toBe("vitest");
    expect(output.suggestions).toEqual([
      "vitest config",
      "how to mock fetch in vitest",
      "vitest vs jest performance",
    ]);
    expect(output.questions).toEqual(["how to mock fetch in vitest"]);
    expect(output.comparisons).toEqual(["vitest vs jest performance"]);
    expect(output.long_tail).toEqual(["how to mock fetch in vitest", "vitest vs jest performance"]);
    expect(output.total_suggestions).toBe(3);
    expect(provenance.source).toBe("google.com/complete");
  });

  it("degrades gracefully to empty suggestions when upstream returns HTTP errors or network failures", async () => {
    fetchMock.mockResolvedValue(new Response("Service Unavailable", { status: 503 }));
    const res1 = await exec({ keyword: "vitest" });
    expect(res1.output.total_suggestions).toBe(0);
    expect(res1.output.suggestions).toEqual([]);

    fetchMock.mockRejectedValue(new Error("network down"));
    const res2 = await exec({ keyword: "vitest" });
    expect(res2.output.total_suggestions).toBe(0);
  });
});
