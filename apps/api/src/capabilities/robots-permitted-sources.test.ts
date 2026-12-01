/**
 * customs-duty-lookup and container-track read only robots-permitted pages
 * (weekly-drift robots sweep, issue #747; DEC-20261023-A).
 *
 * REGRESSION tests fail against main at 9743a243:
 *   - customs-duty-lookup fetched ec.europa.eu/taxation_customs/dds2/taric/
 *     first (disallowed for every agent), and its Access2Markets fallback sent
 *     destination=EU with an optional origin, which Access2Markets answers with
 *     an HTTP 400 page that the LLM was then asked to read.
 *   - container-track fetched maersk.com/tracking/<number> (disallowed), and
 *     sent every other carrier to SeaRates, whose URL now redirects to DP
 *     World's homepage.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchRenderedHtml, extractJsonWithLlm, safeFetch } = vi.hoisted(() => ({
  fetchRenderedHtml: vi.fn(),
  extractJsonWithLlm: vi.fn(),
  safeFetch: vi.fn(),
}));

vi.mock("./lib/browserless-extract.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchRenderedHtml,
}));
vi.mock("./lib/llm-extract.js", () => ({ extractJsonWithLlm }));
vi.mock("../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  safeFetch,
}));

import { getDirectExecutor } from "./index.js";
import { resultsSection, a2mResultsUrl, pickerCodes } from "./customs-duty-lookup.js";
import "./container-track.js";

/** The text Access2Markets renders for 8471.30 from China to Sweden (2026-11-07), trimmed. */
const A2M_RESULTS = `<html><body>
<p>Access2Markets My Trade Assistant Showing search results for 8471.30 from China to Sweden</p>
<p>Results for product code 8471.30 from China to Sweden</p>
<p>Tariffs Taxes Import requirements Trade flow statistics latest update: 31 October 2026</p>
<p>ERGA OMNES Third country duty Tariff 0% EU law:R2204/99 ERGA OMNES Low-value consignment customs duty Tariff 3.00 EUR</p>
<p>${"Footnote text about the low-value consignment duty. ".repeat(10)}</p>
<p>Sources and copyright</p><p>Mendel Verlag rows would be described here.</p>
</body></html>`;

/**
 * Access2Markets' picker for a code split further, in its real markup: each
 * two-digit group sits in its own span (610910 from Viet Nam and 87120030 from
 * China, 2026-11-07, trimmed). A fixture typed as "610910 00 10" passed while
 * production never matched (review of PR #974, round 2).
 */
const node = (desc: string, groups: string[]) =>
  `<li><span class="product-desc">${desc}</span><div class="prod">${groups.map((g) => `<span>${g}</span>`).join("")}</div></li>`;
const A2M_PICKER = `<html><body><h2>Product search</h2>
<div class="resultshelp"> For your search criteria, a match was identified with an HS code. Please continue browsing in the proposed branch of the list of goods and select your product. </div>
<ul>${node("T-shirts, singlets and other vests", ["61", "09"])}${node("Of cotton", ["61", "09", "10"])}
${node("T-shirts", ["61", "09", "10", "00", "10"])}${node("Other", ["61", "09", "10", "00", "90"])}</ul>
<p>Quick links</p><p>News 2026 11 07 12 00</p></body></html>`;
const A2M_PICKER_8 = `<html><body><div> a match was identified with an HS code. </div>
<ul>${node("Bicycles with ball bearings", ["87", "12", "00", "30"])}${node("Consigned from Indonesia", ["87", "12", "00", "30", "10"])}
${node("Other", ["87", "12", "00", "30", "90"])}</ul><p>Quick links</p></body></html>`;

const A2M_400 = `<html><body><p>Bad Request Something went wrong</p>
<p>Wrong parameters, country from and country to are mandatory and must be valid.</p><p>Error 400</p></body></html>`;

beforeEach(() => {
  fetchRenderedHtml.mockReset();
  extractJsonWithLlm.mockReset();
  safeFetch.mockReset();
  // The results-URL probe: by default Access2Markets answers the page itself.
  safeFetch.mockImplementation(async () => new Response("<html></html>", { status: 200 }));
  extractJsonWithLlm.mockResolvedValue({ duty_rate: "0%", duty_type: "ad_valorem", vat_rate: "25%" });
  process.env.ANTHROPIC_API_KEY = "test-key-not-real";
});

describe("customs-duty-lookup", () => {
  const exec = () => getDirectExecutor("customs-duty-lookup")!;

  it("REGRESSION: reads only the Access2Markets results page, never TARIC's disallowed pages", async () => {
    fetchRenderedHtml.mockResolvedValue(A2M_RESULTS);
    const r = await exec()({ hs_code: "8471.30", origin_country: "cn", destination_country: "se" });
    expect(fetchRenderedHtml).toHaveBeenCalledTimes(1);
    const url = String(fetchRenderedHtml.mock.calls[0][0]);
    expect(url).toBe("https://trade.ec.europa.eu/access-to-markets/en/results?product=847130&origin=CN&destination=SE");
    expect(url).not.toMatch(/taxation_customs/);
    expect(r.output).toMatchObject({ hs_code: "847130", resolved_hs_code: "847130", origin_country: "CN", destination: "SE" });
    // The page carries no VAT rate, so one from the model is never passed on.
    expect(r.output.vat_rate).toBeNull();
    expect(r.provenance).toMatchObject({ license: "CC BY 4.0", source_url: url });
    expect(String(r.provenance.attribution)).toMatch(/European Union/);
  });

  it("REGRESSION: a code Access2Markets sends to its disallowed search page asks for a longer code, without rendering", async () => {
    // Production 2026-11-28 and 2026-11-30: 630492 (IN to DE) and 850760 (CN to DE)
    // were answered with HTTP 302 to /access-to-markets/en/search?..., the render
    // followed it into the robots.txt refusal, and the buyer was told the source
    // was unavailable.
    safeFetch.mockImplementation(async () => new Response(null, {
      status: 302,
      headers: { location: "https://trade.ec.europa.eu/access-to-markets/en/search?product=850760&origin=CN&destination=DE" },
    }));
    fetchRenderedHtml.mockRejectedValue(new Error("trade.ec.europa.eu's robots.txt disallows this path for automated agents."));
    await expect(exec()({ hs_code: "850760", origin_country: "CN", destination_country: "DE" })).rejects.toThrow(
      /^'hs_code' must be the full 8- or 10-digit code.*no direct tariff result for "850760".*splits it further or does not list it/,
    );
    expect(fetchRenderedHtml).not.toHaveBeenCalled();
    expect(extractJsonWithLlm).not.toHaveBeenCalled();
  });

  it("probes only the permitted results URL, without following its redirect", async () => {
    fetchRenderedHtml.mockResolvedValue(A2M_RESULTS);
    await exec()({ hs_code: "847130", origin_country: "CN", destination_country: "SE" });
    expect(safeFetch).toHaveBeenCalledTimes(1);
    expect(safeFetch).toHaveBeenCalledWith(
      "https://trade.ec.europa.eu/access-to-markets/en/results?product=847130&origin=CN&destination=SE",
      expect.objectContaining({ maxRedirects: 0, returnOnRedirectCap: true, acquisitionMethod: "public_page_read" }),
    );
    expect(fetchRenderedHtml).toHaveBeenCalledTimes(1);
  });

  it("the search-page refusal is a caller refusal, so it never opens the breaker", async () => {
    const { isCapabilityRefusal } = await import("../lib/capability-refusal.js");
    safeFetch.mockImplementation(async () => new Response(null, {
      status: 302,
      headers: { location: "/access-to-markets/en/search?product=630492&origin=IN&destination=DE" },
    }));
    const err = await exec()({ hs_code: "630492", origin_country: "IN", destination_country: "DE" }).catch((e: unknown) => e);
    expect(isCapabilityRefusal(err)).toBe(true);
    const { isRefusalMessage } = await import("../lib/capability-refusal.js");
    expect(isRefusalMessage((err as Error).message)).toBe(true);
  });

  it("a probe timeout falls through to the render", async () => {
    safeFetch.mockRejectedValue(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }));
    fetchRenderedHtml.mockResolvedValue(A2M_RESULTS);
    const r = await exec()({ hs_code: "847130", origin_country: "CN", destination_country: "SE" });
    expect(r.output.duty_rate).toBe("0%");
  });

  it("a block status on the probe stops the call without rendering", async () => {
    safeFetch.mockImplementation(async () => new Response("slow down", { status: 429 }));
    await expect(exec()({ hs_code: "847130", origin_country: "CN", destination_country: "SE" })).rejects.toThrow();
    expect(fetchRenderedHtml).not.toHaveBeenCalled();
    expect(extractJsonWithLlm).not.toHaveBeenCalled();
  });

  it("a redirect anywhere but the search page still renders the results URL", async () => {
    safeFetch.mockImplementation(async () => new Response(null, {
      status: 302,
      headers: { location: "https://trade.ec.europa.eu/access-to-markets/en/results?product=847130&origin=CN&destination=SE&lang=en" },
    }));
    fetchRenderedHtml.mockResolvedValue(A2M_RESULTS);
    const r = await exec()({ hs_code: "847130", origin_country: "CN", destination_country: "SE" });
    expect(r.output.duty_rate).toBe("0%");
  });

  it("asks for a member state when the caller says EU", async () => {
    fetchRenderedHtml.mockResolvedValue(A2M_RESULTS);
    const r = await exec()({ hs_code: "847130", origin_country: "CN" });
    expect(String(fetchRenderedHtml.mock.calls[0][0])).toMatch(/destination=DE$/);
    expect(r.output.destination).toBe("EU");
    expect(r.output.vat_rate).toBeNull();
    expect(r.provenance.queried_member_state).toBe("DE");
  });

  it("REGRESSION: renders the JavaScript tariff data instead of accepting the navigation-only HTTP shell", async () => {
    // Access2Markets' plain 200 page has substantial navigation text, but
    // the tariff rows and picker choices arrive only after JavaScript runs.
    fetchRenderedHtml.mockImplementation(async (_url, options) => options?.skipFallback
      ? A2M_RESULTS
      : `<h2>Results for product code 8471.30 from China to Sweden</h2><h2>Quick links</h2><p>${"How can I find the import duty? ".repeat(20)}</p>`);
    const r = await exec()({ hs_code: "847130", origin_country: "CN", destination_country: "SE" });
    expect(fetchRenderedHtml).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ source: "strale", skipFallback: true }));
    expect(r.output.duty_rate).toBe("0%");
    expect(extractJsonWithLlm.mock.calls[0][0].prompt).toContain("Third country duty");
  });

  it("REGRESSION: an incomplete results shell never reaches extraction, even with a long footer", async () => {
    fetchRenderedHtml.mockResolvedValue(`<h2>Results for product code 8471.30 from China to Sweden</h2><h2>Quick links</h2><p>${"How can I find the import duty? ".repeat(20)}</p>`);
    await expect(exec()({ hs_code: "847130", origin_country: "CN" })).rejects.toThrow(/did not load tariff data/);
    expect(extractJsonWithLlm).not.toHaveBeenCalled();
  });

  it.each([null, "", "   ", 0, undefined])("REGRESSION: extraction without a usable duty rate (%j) is refused", async (duty_rate) => {
    fetchRenderedHtml.mockResolvedValue(A2M_RESULTS);
    extractJsonWithLlm.mockResolvedValue({ duty_rate, duty_type: "ad_valorem" });
    await expect(exec()({ hs_code: "847130", origin_country: "CN" })).rejects.toThrow(/did not provide a duty rate/);
  });

  it("an unloaded product picker explains that a more specific code is needed", async () => {
    fetchRenderedHtml.mockResolvedValue(`<h2>Product search</h2><p>For your search criteria, a match was identified with an HS code. Please continue browsing.</p><h2>Quick links</h2>`);
    await expect(exec()({ hs_code: "610910", origin_country: "CN" })).rejects.toThrow(/split further.*did not load.*Access2Markets/);
    expect(extractJsonWithLlm).not.toHaveBeenCalled();
  });

  it.each(["unavailable", "8", "...."])("refuses a tariff section whose resolved code is %s before the LLM", async (code) => {
    fetchRenderedHtml.mockResolvedValue(A2M_RESULTS.replace("Results for product code 8471.30", `Results for product code ${code}`));
    await expect(exec()({ hs_code: "847130", origin_country: "CN", destination_country: "SE" })).rejects.toThrow(/could not confirm the product code/);
    expect(extractJsonWithLlm).not.toHaveBeenCalled();
  });

  it("REGRESSION: an Access2Markets error page throws instead of reaching the LLM", async () => {
    fetchRenderedHtml.mockResolvedValue(A2M_400);
    await expect(exec()({ hs_code: "847130", origin_country: "CN", destination_country: "SE" })).rejects.toThrow(
      /no tariff results/,
    );
    expect(extractJsonWithLlm).not.toHaveBeenCalled();
  });

  it("a code split further is refused with the codes to use, before the LLM", async () => {
    fetchRenderedHtml.mockResolvedValue(A2M_PICKER);
    await expect(exec()({ hs_code: "610910", origin_country: "VN", destination_country: "DE" })).rejects.toThrow(
      /split further.*6109100010, 6109100090/,
    );
    expect(extractJsonWithLlm).not.toHaveBeenCalled();
    expect(pickerCodes("no picker here")).toBeNull();
  });

  it.each([
    ["a picker with codes", () => A2M_PICKER],
    ["a picker whose codes did not load", () => `<h2>Product search</h2><p>For your search criteria, a match was identified with an HS code. Please continue browsing.</p><h2>Quick links</h2>`],
  ])("REGRESSION: %s is a caller refusal on all three health paths", async (_label, page) => {
    // 2026-12-01 follow-up: both picker answers were plain Errors, so three
    // callers sending a split code in a row opened the breaker, and the floor
    // counted each one against the tool.
    const { isCapabilityRefusal, isRefusalMessage } = await import("../lib/capability-refusal.js");
    const { classifyTransactionFailure } = await import("../lib/transaction-failure-taxonomy.js");
    fetchRenderedHtml.mockResolvedValue(page());
    const err = await exec()({ hs_code: "610910", origin_country: "VN", destination_country: "DE" }).catch((e: unknown) => e);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(isRefusalMessage((err as Error).message)).toBe(true);
    expect(classifyTransactionFailure((err as Error).message)).toBe("caller_input");
    const { isUserInputError } = await import("../lib/circuit-breaker.js");
    expect(isUserInputError((err as Error).message)).toBe(true);
  });

  it("an empty picker for a full 10-digit code stays a tool failure, so a broken render is not hidden", async () => {
    const { isCapabilityRefusal } = await import("../lib/capability-refusal.js");
    fetchRenderedHtml.mockResolvedValue(`<h2>Product search</h2><p>For your search criteria, a match was identified with an HS code. Please continue browsing.</p><h2>Quick links</h2>`);
    const err = await exec()({ hs_code: "6109100010", origin_country: "VN", destination_country: "DE" }).catch((e: unknown) => e);
    expect(String(err)).toMatch(/listed no codes/);
    expect(isCapabilityRefusal(err)).toBe(false);
  });

  it("a picker that repeats the caller's 8-digit code lists only the longer ones", async () => {
    fetchRenderedHtml.mockResolvedValue(A2M_PICKER_8);
    const err = await exec()({ hs_code: "87120030", origin_country: "CN", destination_country: "DE" }).catch((e: Error) => e);
    expect(String(err)).toMatch(/codes: 8712003010, 8712003090\.$/);
  });

  it.each([
    [{ hs_code: "847130" }, /origin_country' is required/],
    [{ hs_code: "847130", origin_country: "DE" }, /is an EU member state/],
    [{ hs_code: "847130", origin_country: "CN", destination_country: "US" }, /must be an EU member state/],
    [{ hs_code: "8471", origin_country: "CN" }, /6 to 10 digits/],
    [{ origin_country: "CN" }, /'hs_code' is required/],
  ])("refuses %j before any fetch", async (input, message) => {
    await expect(exec()(input)).rejects.toThrow(message);
    expect(fetchRenderedHtml).not.toHaveBeenCalled();
  });

  it("resultsSection cuts the page at the results and stops before the copyright section", () => {
    const s = resultsSection("nav Results for product code 8471.30 from China to Sweden Tariffs 0% Sources and copyright Mendel");
    expect(s?.resolvedCode).toBe("847130");
    expect(s?.text).not.toMatch(/Mendel/);
    expect(resultsSection("Wrong parameters, country from and country to are mandatory")).toBeNull();
    expect(a2mResultsUrl("847130", "CN", "SE")).toMatch(/^https:\/\/trade\.ec\.europa\.eu\/access-to-markets\/en\/results\?/);
  });
});

describe("container-track", () => {
  const exec = () => getDirectExecutor("container-track")!;
  // Valid ISO 6346 numbers (check digit computed by the executor's own rule).
  const MAERSK = "MAEU1234565";
  const EVERGREEN = "EGLV1234567";

  it("REGRESSION: never fetches maersk.com for a Maersk container", async () => {
    const r = await exec()({ container_number: MAERSK, carrier: "Maersk" });
    expect(fetchRenderedHtml).not.toHaveBeenCalled();
    expect(r.output.status).toBe("tracking_unavailable");
    expect(String(r.output.note)).toMatch(/only for MSC, CMA CGM \(including APL\) and Hapag-Lloyd/);
    // The link is the tracking form robots.txt allows, not the per-container page.
    expect((r.output.tracking_urls as Record<string, string>).maersk).toBe("https://www.maersk.com/tracking/");
  });

  it("REGRESSION: no longer sends other carriers to SeaRates", async () => {
    const r = await exec()({ container_number: EVERGREEN, carrier: "Evergreen" });
    expect(fetchRenderedHtml).not.toHaveBeenCalled();
    expect(r.output.tracking_urls).not.toHaveProperty("searates");
    expect(r.output.tracking_urls).toHaveProperty("track_trace");
  });

  it("still reads live status from a permitted carrier page", async () => {
    fetchRenderedHtml.mockResolvedValue(`<html><body><p>${"Container status Loaded on vessel. ".repeat(20)}</p></body></html>`);
    extractJsonWithLlm.mockResolvedValue({ status: "Loaded on Vessel", events: [] });
    const r = await exec()({ container_number: "MSCU1234565", carrier: "MSC" });
    expect(String(fetchRenderedHtml.mock.calls[0][0])).toMatch(/^https:\/\/www\.msc\.com\/track-a-shipment\?/);
    expect(r.output.status).toBe("Loaded on Vessel");
    expect(r.provenance.source).toBe("carrier-website");
  });
});
