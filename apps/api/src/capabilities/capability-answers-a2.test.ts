/**
 * Regression tests for the 2026-12-21 Google-audit batch "capability answers
 * a2": each test fails on the pre-fix code and passes on the fix.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CapabilityExecutor } from "./index.js";

// Cobalt's monthly cap (lib/vendor-monthly-cap.ts) counts in Postgres; there is
// none here, so grant a slot and let the executor reach the network it is
// tested against. The cap itself is tested in vendor-monthly-cap.test.ts.
vi.mock("../lib/vendor-monthly-cap.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/vendor-monthly-cap.js")>()),
  reserveMonthlyVendorCall: async () => ({ count: 1, windowStart: "2026-12-01T00:00:00.000Z", release: async () => {} }),
}));

let fetchMock: ReturnType<typeof vi.fn>;

async function load(slug: string, module: string): Promise<CapabilityExecutor> {
  vi.resetModules();
  const index = await import("./index.js");
  await import(module);
  const exec = index.getDirectExecutor(slug);
  if (!exec) throw new Error(`${slug} is not registered`);
  return exec;
}

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });

/** An OSV batch answer with no vulnerabilities, one entry per query sent. */
const osv = (init?: RequestInit) =>
  json({ results: (JSON.parse(String(init?.body ?? "{}")).queries ?? []).map(() => ({})) });

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("node:dns/promises");
  vi.doUnmock("../lib/anthropic-client.js");
  vi.doUnmock("./lib/llm-extract.js");
  vi.unstubAllEnvs();
});

describe("phone-type-detect uses the build that carries number types", () => {
  it("classifies a Swedish mobile number instead of 'unknown'", async () => {
    const exec = await load("phone-type-detect", "./phone-type-detect.js");
    const { output } = await exec({ phone_number: "+46701234567" });
    expect(output).toMatchObject({ phone_type: "mobile", is_mobile: true, sms_capable: true });
  });
});

describe("dependency-audit says when it audited only the first 50", () => {
  it("flags truncation for a package.json with 55 dependencies", async () => {
    const deps: Record<string, string> = {};
    for (let i = 0; i < 55; i++) deps[`pkg-${i}`] = "1.0.0";
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("osv.dev")) return osv(init);
      return json({ "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": {} } });
    });
    const exec = await load("dependency-audit", "./dependency-audit.js");
    const { output } = await exec({ package_json: JSON.stringify({ dependencies: deps }) });
    expect(output).toMatchObject({
      total_dependencies: 50,
      declared_dependencies: 55,
      audited_dependencies: 50,
      truncated: true,
    });
    expect(String(output.truncation_note)).toContain("5");
  });

  it("reports truncated false when everything was audited", async () => {
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) =>
      String(input).includes("osv.dev") ? osv(init) : json({ "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": {} } }),
    );
    const exec = await load("dependency-audit", "./dependency-audit.js");
    const { output } = await exec({ package_json: JSON.stringify({ dependencies: { a: "1.0.0" } }) });
    expect(output).toMatchObject({ declared_dependencies: 1, truncated: false });
  });
});

describe("vat-validate CH path throws on an unreadable answer", () => {
  const parsed = { countryCode: "CH", number: "123456789", full: "CHE123456789" } as never;
  it("throws instead of returning valid:false when the result tag is missing", async () => {
    fetchMock.mockResolvedValue(new Response("<Envelope><Body></Body></Envelope>", { status: 200 }));
    vi.resetModules();
    const { uidChProvider } = await import("./lib/vat-providers/uid-ch.js");
    await expect(uidChProvider.validate(parsed)).rejects.toThrow(/could not be read/);
  });
  it("still returns valid:false for an explicit false", async () => {
    fetchMock.mockResolvedValue(
      new Response("<E><B><ValidateVatNumberResult>false</ValidateVatNumberResult></B></E>", { status: 200 }),
    );
    vi.resetModules();
    const { uidChProvider } = await import("./lib/vat-providers/uid-ch.js");
    await expect(uidChProvider.validate(parsed)).resolves.toMatchObject({ valid: false });
  });
});

describe("mx-lookup reads DMARC from _dmarc.<domain>", () => {
  it("returns the record published at _dmarc and ignores the apex", async () => {
    const resolveTxt = vi.fn(async (name: string) =>
      name === "_dmarc.example.com" ? [["v=DMARC1; p=reject"]] : [["v=spf1 -all"]],
    );
    const none = vi.fn(async () => []);
    vi.resetModules();
    vi.doMock("node:dns/promises", () => ({
      default: { resolveMx: none, resolve4: none, resolve6: none, resolveNs: none, resolveTxt, resolveSoa: vi.fn(async () => { throw Object.assign(new Error("x"), { code: "ENODATA" }); }) },
    }));
    const index = await import("./index.js");
    await import("./mx-lookup.js");
    const { output } = await index.getDirectExecutor("mx-lookup")!({ domain: "example.com" });
    expect(output).toMatchObject({ dmarc_record: "v=DMARC1; p=reject", has_dmarc: true, spf_record: "v=spf1 -all" });
  });
});

describe("invoice-extract and resume-parse send PDFs as documents", () => {
  const PDF_B64 = Buffer.from("%PDF-1.4 test").toString("base64");
  async function run(slug: string, module: string, input: Record<string, unknown>) {
    const create = vi.fn(async () => ({ content: [{ type: "text", text: '{"vendor_name":"A","total_amount":1,"name":"A","skills":["x"]}' }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }));
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.resetModules();
    vi.doMock("../lib/anthropic-client.js", () => ({ createAnthropicClient: () => ({ messages: { create } }) }));
    const index = await import("./index.js");
    await import(module);
    await index.getDirectExecutor(slug)!(input).catch(() => undefined);
    return (create.mock.calls[0] as unknown[])[0] as { messages: Array<{ content: Array<{ type: string; source: { media_type: string } }> }> };
  }
  it.each([
    ["invoice-extract", "./invoice-extract.js"],
    ["resume-parse", "./resume-parse.js"],
  ])("%s: base64 PDF becomes a document block with application/pdf", async (slug, module) => {
    const req = await run(slug, module, { base64: PDF_B64 });
    const block = req.messages[0].content[0];
    expect(block.type).toBe("document");
    expect(block.source.media_type).toBe("application/pdf");
  });
  it("invoice-extract: a PNG stays an image", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]).toString("base64");
    const req = await run("invoice-extract", "./invoice-extract.js", { base64: png });
    expect(req.messages[0].content[0]).toMatchObject({ type: "image", source: { media_type: "image/png" } });
  });
});

describe("us-company-data-cobalt never reports an empty result as found", () => {
  // Cobalt's documented answers (2026-12-22 review): an empty or shapeless
  // body is not a no-match answer, so it throws unbilled rather than resolve.
  // The full shape table lives in us-company-data-cobalt.test.ts.
  async function call(body: unknown, name = "Acme Inc") {
    vi.stubEnv("COBALT_API_KEY", "k");
    fetchMock.mockResolvedValue(json(body));
    const exec = await load("us-company-data-cobalt", "./us-company-data-cobalt.js");
    return (await exec({ company_name: name, state: "CA" })).output;
  }
  it("{results: []} is not an answer: unbilled throw, never found:true", async () => {
    await expect(call({ status: "Complete", statusCode: 200, results: [] })).rejects.toThrow(/Upstream unavailable/);
  });
  it("[] is not an answer: unbilled throw", async () => {
    await expect(call([])).rejects.toThrow(/Upstream unavailable/);
  });
  it("the no-exact-match answer gives found:false", async () => {
    expect(await call({ status: "Complete", statusCode: 200, alternativeResults: [] })).toMatchObject({ found: false });
  });
  it("prefers the exact-name match over the first row", async () => {
    const out = await call({ status: "Complete", statusCode: 200, results: [{ title: "Acme Holdings" }, { title: "Acme Inc" }] });
    expect(out).toMatchObject({ found: true, company_name: "Acme Inc" });
  });
});

describe("belgian-company-data does not invent an active status", () => {
  it("returns status null when the upstream sends none", async () => {
    vi.stubEnv("CBEAPI_KEY", "k");
    fetchMock.mockImplementation(async () =>
      json({ cbe_number: "0417497106", cbe_number_formatted: "0417.497.106", denomination: "X NV", address: {}, activities: [], establishments: [] }),
    );
    const exec = await load("belgian-company-data", "./belgian-company-data.js");
    const { output } = await exec({ enterprise_number: "0417497106" });
    expect(output.status).toBeNull();
  });
});

describe("polish-company-data refuses names, as its manifest now says", () => {
  it("throws for a company name and the manifest asks only for the KRS number", async () => {
    const exec = await load("polish-company-data", "./polish-company-data.js");
    await expect(exec({ company_name: "Orlen" })).rejects.toThrow(/KRS number/);
    const { readFileSync } = await import("node:fs");
    const yaml = readFileSync(new URL("../../../../manifests/polish-company-data.yaml", import.meta.url), "utf8");
    expect(yaml).not.toMatch(/KRS number \(10 digits\) or company name/);
  });
});

describe("cron-explain does not echo an ignored timezone as applied", () => {
  it("reports UTC and that the requested timezone was not applied", async () => {
    const exec = await load("cron-explain", "./cron-explain.js");
    const { output } = await exec({ cron_expression: "0 9 * * 1-5", timezone: "Europe/Stockholm" });
    expect(output).toMatchObject({ timezone: "UTC", requested_timezone: "Europe/Stockholm", timezone_applied: false });
  });
  it("adds nothing extra when no timezone was requested", async () => {
    const exec = await load("cron-explain", "./cron-explain.js");
    const { output } = await exec({ cron_expression: "0 9 * * *" });
    expect(output).toMatchObject({ timezone: "UTC" });
    expect(output).not.toHaveProperty("requested_timezone");
  });
});

describe("youtube-summarize returns no invented timestamps", () => {
  it("drops timestamps_of_interest even if the model returns them", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.resetModules();
    vi.doMock("./lib/llm-extract.js", () => ({
      extractJsonWithLlm: vi.fn(async (args: { prompt: string }) => {
        expect(args.prompt).not.toContain("timestamps_of_interest");
        return { summary: "s", key_points: [], topics: [], timestamps_of_interest: [{ time: "1:00", topic: "made up" }] };
      }),
    }));
    vi.doMock("../lib/robots-txt.js", () => ({ assertRobotsAllowed: vi.fn(async () => undefined) }));
    const page = `<html>"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=abc123def45\\u0026lang=en"}]}}</html>`;
    vi.doMock("../lib/safe-fetch.js", () => ({
      safeFetch: vi.fn(async () => new Response(page, { status: 200 })),
      discardBody: vi.fn(async () => undefined),
    }));
    fetchMock.mockImplementation(async (input: unknown) =>
      String(input).includes("timedtext") ? new Response('<transcript><text start="1.0" dur="2">hello</text></transcript>', { status: 200 }) : json({ title: "T", author_name: "C" }),
    );
    const index = await import("./index.js");
    await import("./youtube-summarize.js");
    const { output } = await index.getDirectExecutor("youtube-summarize")!({ url: "https://www.youtube.com/watch?v=abc123def45" });
    expect(output).not.toHaveProperty("timestamps_of_interest");
    expect(output.video_id).toBe("abc123def45");
    vi.doUnmock("../lib/safe-fetch.js");
    vi.doUnmock("../lib/robots-txt.js");
  });
});
