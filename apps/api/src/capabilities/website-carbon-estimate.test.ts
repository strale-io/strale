/** website-carbon-estimate: the Sustainable Web Design Model v4, and what was and was not measured. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const safeFetch = vi.fn();
vi.mock("../lib/safe-fetch.js", async (original) => ({ ...(await original<object>()), safeFetch }));

const { getExecutor } = await import("./index.js");
await import("./website-carbon-estimate.js");

const page = async (bytes: number, headers: Record<string, string> = {}) => {
  safeFetch.mockResolvedValue(new Response("a".repeat(bytes), { status: 200, headers }));
  return (await getExecutor("website-carbon-estimate")!({ url: "https://example.com" })).output as Record<string, any>;
};

beforeEach(() => safeFetch.mockReset());

describe("website-carbon-estimate", () => {
  // sustainablewebdesign.org/digital-carbon-ratings/: transfer size in kB, grams per view, rating.
  it.each([
    [272_510, 0.04, "A+"], [531_150, 0.079, "A"], [975_850, 0.145, "B"], [1_410_390, 0.209, "C"],
    [1_875_010, 0.278, "D"], [2_419_560, 0.359, "E"],
  ])("%s bytes give %s g, as the model's own table", async (bytes, grams) => {
    expect((await page(bytes)).co2_grams_per_view).toBeCloseTo(grams, 2);
  });

  it("uses the model's rating scale", async () => {
    // Bytes just below each limit in grams.
    for (const [bytes, rating] of [[269_000, "A+"], [532_000, "A"], [978_000, "B"], [1_409_000, "C"], [1_875_000, "D"], [2_422_000, "E"], [2_430_000, "F"]] as const) {
      expect((await page(bytes)).rating, String(bytes)).toBe(rating);
    }
  });

  it("counts a compressed page as sent, not as unpacked", async () => {
    const out = await page(1_000_000, { "content-encoding": "gzip", "content-length": "200000" });
    expect(out).toMatchObject({ page_size_bytes: 1_000_000, transferred_bytes: 200_000, rating: "A+" });
    expect(out.co2_grams_per_view).toBeCloseTo(0.0296, 4);
  });

  it("says when the size as sent is not known", async () => {
    const out = await page(100_000, { "content-encoding": "br" });
    expect(out.transferred_bytes).toBeNull();
    expect(out.notes.join(" ")).toMatch(/unpacked size was used/);
  });

  it("says that only the HTML document was measured, and compares with no other site", async () => {
    const out = await page(50_000);
    expect(out).toMatchObject({ measured: "html_document", cleaner_than_percent: null, annual_views_assumed: 120_000 });
    expect(out.notes[0]).toMatch(/Images, scripts, styles and fonts are not counted/);
    expect(out.annual_co2_kg).toBeCloseTo(0.89, 2);
    expect(out.recommendations.join(" ")).toMatch(/gzip or Brotli/);
  });
});
