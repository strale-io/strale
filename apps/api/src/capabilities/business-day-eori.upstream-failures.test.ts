/**
 * Swallowed-upstream-failure fixes, wave 2a: eori-validate (row 19);
 * archive/sessions/2026-11-06-swallowed-upstream-failures-audit.md.
 *
 * eori-validate answered `valid: null` (service down) or `valid: false` (a
 * reply it could not read), all billed. Each now throws, unbilled. A number
 * the EORI service says is not valid keeps its output. business-day-check (row
 * 17) no longer calls an upstream; its tests are in business-day-check.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CapabilityExecutor } from "./index.js";

let fetchMock: ReturnType<typeof vi.fn>;

/** Fresh modules per test. */
async function load(slug: string, module: string): Promise<CapabilityExecutor> {
  vi.resetModules();
  const index = await import("./index.js");
  await import(module);
  const exec = index.getDirectExecutor(slug);
  if (!exec) throw new Error(`${slug} is not registered`);
  return exec;
}

async function expectUnbilledUpstreamFailure(promise: Promise<unknown>): Promise<Error & { retryable?: boolean }> {
  const err = await promise.then(
    (r) => {
      throw new Error(`expected a throw, got a billable result: ${JSON.stringify((r as { output?: unknown }).output)}`);
    },
    (e: unknown) => e,
  );
  expect((err as Error).name).toBe("UpstreamUnavailableError");
  expect((err as Error).message).not.toMatch(/not found|invalid|missing|required/i);
  const { outcomeFromError } = await import("../lib/execution-outcome.js");
  expect(outcomeFromError(err)).toMatchObject({ billable: false, failure_class: "provider_unavailable" });
  return err as Error & { retryable?: boolean };
}

async function expectBillable(slug: string, output: unknown): Promise<void> {
  const { assertBillableOutput } = await import("../lib/execution-outcome.js");
  expect(() => assertBillableOutput(slug, output)).not.toThrow();
}

const status = (code: number, body = "") => new Response(body, { status: code });
const networkError = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
const timeout = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");

const failures: Array<[string, () => Promise<Response>, boolean]> = [
  ["HTTP 503", async () => status(503), true],
  ["HTTP 429", async () => status(429), true],
  ["network error", async () => { throw networkError(); }, true],
  ["timeout", async () => { throw timeout(); }, true],
];

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// ─── eori-validate (row 19) ─────────────────────────────────────────────────

const soap = (result: string) =>
  new Response(
    `<?xml version="1.0"?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><ns2:validateEORIResponse xmlns:ns2="http://eori.ws.eos.dds.s/"><return><requestDate>11/11/2026</requestDate>${result}</return></ns2:validateEORIResponse></S:Body></S:Envelope>`,
    { status: 200, headers: { "content-type": "text/xml" } },
  );
const EORI = { eori: "DE123456789012345" };

describe("eori-validate: service failures throw (row 19)", () => {
  it("refuses a GB EORI before the EU service, while XI still reaches it", async () => {
    const exec = await load("eori-validate", "./eori-validate.js");
    const gb = await exec({ eori: "GB123456789000" }).catch((error: unknown) => error) as Error & { details?: Record<string, unknown> };
    expect(gb.name).toBe("CapabilityRefusalError");
    expect(gb.details).toMatchObject({ field: "eori", fix: expect.stringContaining("HMRC") });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(soap("<result><eori>XI123456789000</eori><status>0</status><statusDescr>Valid</statusDescr></result>"));
    await expect(exec({ eori: "XI123456789000" })).resolves.toMatchObject({ output: { valid: true } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([...failures, ["HTTP 500 SOAP fault", async () => status(500, "<S:Fault>server</S:Fault>"), true] as const])(
    "throws, unbilled, when the EORI service fails with %s",
    async (_label, answer, retryable) => {
      fetchMock.mockImplementation(answer);
      const exec = await load("eori-validate", "./eori-validate.js");
      const err = await expectUnbilledUpstreamFailure(exec(EORI));
      expect(err.message).toContain("EU EORI validation service");
      expect(err.retryable).toBe(retryable);
    },
  );

  it("throws, not retryable, when the endpoint is gone (404)", async () => {
    fetchMock.mockImplementation(async () => status(404));
    const exec = await load("eori-validate", "./eori-validate.js");
    const err = await expectUnbilledUpstreamFailure(exec(EORI));
    expect(err.retryable).toBe(false);
  });

  it("throws, unbilled, when a 200 reply carries no validation status (it used to read valid: false)", async () => {
    fetchMock.mockImplementation(async () => status(200, "<html><body>Service under maintenance</body></html>"));
    const exec = await load("eori-validate", "./eori-validate.js");
    const err = await expectUnbilledUpstreamFailure(exec(EORI));
    expect(err.message).toContain("no validation status");
  });

  it("keeps the real negative: a number the service says is not valid", async () => {
    fetchMock.mockImplementation(async () =>
      soap("<result><eori>DE123456789012345</eori><status>1</status><statusDescr>Not valid</statusDescr></result>"),
    );
    const exec = await load("eori-validate", "./eori-validate.js");
    const r = await exec(EORI);
    expect(r.output).toEqual({
      valid: false,
      eori_number: "DE123456789012345",
      country_code: "DE",
      trader_name: null,
      trader_address: null,
      street: null,
      city: null,
      postal_code: null,
      country: null,
    });
    await expectBillable("eori-validate", r.output);
  });

  it("keeps the positive answer", async () => {
    fetchMock.mockImplementation(async () =>
      soap("<result><eori>DE123456789012345</eori><status>0</status><statusDescr>Valid</statusDescr><name>Example GmbH</name><city>Berlin</city></result>"),
    );
    const exec = await load("eori-validate", "./eori-validate.js");
    const r = await exec(EORI);
    expect(r.output).toMatchObject({ valid: true, trader_name: "Example GmbH", city: "Berlin" });
  });

  it("reads the XML escapes in a name and an address once", async () => {
    fetchMock.mockImplementation(async () =>
      soap("<result><eori>DE123456789012345</eori><status>0</status><statusDescr>Valid</statusDescr><name>A &amp; B &amp;lt; GmbH</name><address>Road 1 &amp; 2</address><city>K&#246;ln&#0;</city><country> </country></result>"),
    );
    const exec = await load("eori-validate", "./eori-validate.js");
    const r = await exec(EORI);
    expect(r.output).toMatchObject({ trader_name: "A & B &lt; GmbH", trader_address: "Road 1 & 2", city: "Köln&#0;", country: null, street: null });
  });

  it("still answers a malformed number from the format check without calling the service", async () => {
    const exec = await load("eori-validate", "./eori-validate.js");
    const r = await exec({ eori: "12" });
    expect(r.output).toMatchObject({ valid: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
