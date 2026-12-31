/** email-reputation-score: whether the domain takes mail, and nothing claimed about a domain that was not looked up. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dns = vi.hoisted(() => ({ resolveMx: vi.fn(), resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock("node:dns/promises", () => ({ ...dns, default: dns }));

import { getExecutor } from "./index.js";
import "./email-reputation-score.js";

const run = async (email: string) => (await getExecutor("email-reputation-score")!({ email })).output as Record<string, any>;
const no = (code: string) => async () => { throw Object.assign(new Error(code), { code }); };
const impact = (out: Record<string, any>, factor: string) => out.factors.find((f: any) => f.factor === factor)?.impact;

beforeEach(() => {
  dns.resolveMx.mockResolvedValue([{ exchange: "mx.example.com", priority: 10 }]);
  dns.resolve4.mockImplementation(no("ENODATA"));
  dns.resolve6.mockImplementation(no("ENODATA"));
});

describe("email-reputation-score", () => {
  it("knows the disposable domains that email-validate knows, and their subdomains", async () => {
    for (const domain of ["mailinator.com", "0-mail.com", "abc.mailinator.com", "tempmail.com"]) {
      expect(await run(`jane.doe@${domain}`), domain).toMatchObject({ provider_type: "disposable", risk_level: "high" });
    }
    expect((await run("jane.doe@mailinator.com.example.org")).provider_type).toBe("custom");
  });

  it("ranks no large provider above another", async () => {
    const scores = await Promise.all(["gmail.com", "aol.com", "yahoo.com", "zoho.com"].map(async (d) => (await run(`jane.doe@${d}`)).reputation_score));
    expect(new Set(scores)).toEqual(new Set([75]));
  });

  it("does not call an unknown domain a corporate one", async () => {
    expect(JSON.stringify(await run("jane.doe@example.org"))).not.toMatch(/corporate/i);
  });

  it.each([
    ["a null MX", async () => [{ exchange: "", priority: 0 }]],
    ["a name that does not exist", no("ENOTFOUND")],
    ["no MX and no address", no("ENODATA")],
    ["an empty MX answer and no address", async () => []],
  ])("treats %s as a domain that takes no mail", async (_label, mx) => {
    dns.resolveMx.mockImplementation(mx);
    expect(await run("jane.doe@example.org")).toMatchObject({ reputation_score: 15, risk_level: "critical" });
  });

  it("knows that mail goes to the domain's own address without an MX", async () => {
    dns.resolveMx.mockImplementation(no("ENODATA"));
    dns.resolve6.mockResolvedValue(["2001:db8::1"]);
    const out = await run("jane.doe@example.org");
    expect(impact(out, "no_mx")).toBe(-10);
    expect(out.factors.find((f: any) => f.factor === "no_mx").detail).not.toMatch(/cannot receive/);
  });

  it("throws, unbilled, when the address lookup gets no answer", async () => {
    dns.resolveMx.mockImplementation(no("ENODATA"));
    dns.resolve4.mockImplementation(no("ETIMEOUT"));
    await expect(run("jane.doe@example.org")).rejects.toThrow(/DNS A query/);
  });

  it("does not take a name for a test address", async () => {
    for (const local of ["tempest", "testa.rossi", "temple"]) expect(impact(await run(`${local}@example.org`), "suspicious_local"), local).toBeUndefined();
    for (const local of ["test", "test1", "test.user", "testuser", "noreply", "no-reply", "temp-7"]) expect(impact(await run(`${local}@example.org`), "suspicious_local"), local).toBe(-10);
  });

  it("gives null, not nothing, for the domain of an address that is not valid", async () => {
    expect(await run("not an address")).toMatchObject({ email_valid: false, domain: null, provider_type: null });
  });
});
