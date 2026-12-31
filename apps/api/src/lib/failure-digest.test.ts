import { describe, expect, it, vi } from "vitest";

vi.mock("../db/index.js", () => ({ getDb: () => ({ execute: async () => [{ slug: "test-tool", status: "failed", error: "upstream exploded", n: 3 }] }) }));
vi.mock("./alert-bus.js", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), deliverToBus: async () => true }));

import { buildFailureDigest, normalizeErrorSignature, renderFailureDigest, sendFailureDigest, SIGNATURE_MAX } from "./failure-digest.js";
import { observeJobOutcome } from "./job-run-context.js";

/** Strings that must never survive normalisation, whatever the message around them says. */
const SECRETS = [
  "acme-secret-corp.example", "customer-site.io", "10.20.30.40", "jane.doe@example.com", "SE5567037486",
  "Volvo Cars Corporation", "Storgatan 12", "acme-gmbh", "bigcustomer", "55 67", "11 22", "Record Image", "Recordé", "intranet", "octocatsecret", "Anna", "Svensson", "jsmith", "Volvo", "Acme", "sk_live_abc123", "2001:db8::ff00:42", "/private/path/file.pdf",
];

const NASTY: string[] = [
  "Could not fetch acme-secret-corp.example (HTTP 403). Check the URL is correct and publicly accessible.",
  "Site refused automated access: customer-site.io refuses automated access (HTTP 403). Strale stops at a site's block",
  "HTTP 404 from https://customer-site.io/a/b?token=sk_live_abc123#frag",
  "No Swedish company found matching Volvo Cars Corporation",
  "Invalid IBAN format: SE5567037486",
  'Unexpected response {"email":"jane.doe@example.com","host":"customer-site.io"}',
  "Could not connect to 10.20.30.40:8080",
  "connect ECONNREFUSED 2001:db8::ff00:42",
  "Address not found: 'Storgatan 12, Stockholm'",
  'Domain "acme-secret-corp.example" has no DNS records',
  "Failed to fetch /private/path/file.pdf",
  "Lookup failed for jane.doe@example.com",
  "Request to www.customer-site.io timed out after 15000ms",
  "Invalid token sk_live_abc123 rejected",
  "No DNS records found for \"acme-secret-corp.example\". Domain may not exist.",
  "Could not geocode Storgatan 12 Stockholm Sweden",
  "ENOTFOUND acme-gmbh",
  "getaddrinfo ENOTFOUND bigcustomer",
  "fetch failed: getaddrinfo ENOTFOUND intranet",
  "Could not access repo octocat/secret-repo. It may be private.",
  "Entity Acme not found in registry",
  "Company Volvo not found",
  "Person Anna Svensson matched no records",
  "User not found jsmith",
  "lookup failed Acme",
  "Invalid org number 55 67 03 74 85",
  "Invalid phone +46 70 12 34 56",
  "Company 55 67 03 not found",
  "Postal code 11 22 not found",
  "Could not find Record Image Corp",
  "Domain Record Image not found",
  "Recordé not found",
  "RECORD IMAGE not found",
];

describe("normalizeErrorSignature — privacy boundary", () => {
  it.each(NASTY)("never echoes a host, input, email, IP or id: %s", (raw) => {
    const out = normalizeErrorSignature(raw);
    for (const secret of SECRETS) expect(out, `leaked ${secret}`).not.toContain(secret);
    expect(out.replace(/\[HTTP [0-9/]+\]$/, "")).not.toMatch(/\d{3,}/);
    expect(out).not.toMatch(/@|:\/\/|\bwww\./);
    expect(out.length).toBeLessThanOrEqual(SIGNATURE_MAX);
  });

  it("keeps a bare number only if it is a status code in brackets", () => {
    expect(normalizeErrorSignature("Request failed after 15000ms with 3 retries")).not.toMatch(/\d{3,}/);
  });

  it("keeps our fixed wording and the HTTP status code", () => {
    expect(normalizeErrorSignature("Could not fetch acme-secret-corp.example (HTTP 403). Check the URL is correct and publicly accessible."))
      .toMatch(/^Could not fetch/);
    expect(normalizeErrorSignature("Could not fetch acme-secret-corp.example (HTTP 403). Check the URL is correct")).toContain("[HTTP 403]");
    expect(normalizeErrorSignature("The target site (customer-site.io) returned a server error (HTTP 503).")).toContain("[HTTP 503]");
  });

  it("cuts after the first colon, where our messages put the echoed subject", () => {
    expect(normalizeErrorSignature("Invalid ABN format: 12345678901")).toBe("Invalid ABN format");
  });

  it("truncates to the limit and handles empty and multi-line input", () => {
    expect(normalizeErrorSignature(null)).toBe("(no message)");
    expect(normalizeErrorSignature("   ")).toBe("(no message)");
    const long = normalizeErrorSignature("word ".repeat(100));
    expect(long.length).toBeLessThanOrEqual(SIGNATURE_MAX);
    expect(normalizeErrorSignature("First line\nSecond line with customer-site.io")).toBe("First line");
  });

  it("a stack trace with paths and a host leaks neither", () => {
    const out = normalizeErrorSignature("TypeError: Cannot read properties of undefined\n    at /app/dist/x.js:10:5 customer-site.io");
    expect(out).not.toContain("customer-site.io");
    expect(out).not.toContain("/app");
  });
});

describe("buildFailureDigest", () => {
  const rows = [
    { slug: "a-tool", status: "completed", error: null, n: 90 },
    { slug: "a-tool", status: "failed", error: "Site refused automated access: customer-site.io refuses automated access (HTTP 403). Strale stops at a site's block", n: 6 },
    { slug: "a-tool", status: "failed", error: "Site refused automated access: other-site.io refuses automated access (HTTP 403). Strale stops at a site's block", n: 4 },
    { slug: "a-tool", status: "failed", error: "'address' is required", n: 2 },
    { slug: "b-tool", status: "failed", error: "Request timed out", n: 1 },
  ];
  const digest = buildFailureDigest(rows, { from: "2026-12-14T00:00:00.000Z", to: "2026-12-20T23:59:59.999Z" });

  it("merges errors that differ only in the echoed host, ranks tools by failures", () => {
    expect(digest.tools.map((t) => t.slug)).toEqual(["a-tool", "b-tool"]);
    const a = digest.tools[0]!;
    expect(a).toMatchObject({ attempts: 102, failed: 12 });
    const blocked = a.classes.find((c) => c.cls === "target_blocked")!;
    expect(blocked.failed).toBe(10);
    expect(blocked.signatures).toHaveLength(1);
    expect(blocked.signatures[0]!.n).toBe(10);
  });

  it("limits tools to 15 and signatures per class to 5", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ slug: `t${String(i).padStart(2, "0")}`, status: "failed", error: "Request timed out", n: 20 - i }));
    expect(buildFailureDigest(many, { from: "f", to: "t" }).tools).toHaveLength(15);
    const sigs = Array.from({ length: 9 }, (_, i) => ({ slug: "x", status: "failed", error: `Reason number ${"abcdefghi"[i]} happened`, n: 1 + i }));
    const c = buildFailureDigest(sigs, { from: "f", to: "t" }).tools[0]!.classes;
    expect(c.reduce((n, k) => Math.max(n, k.signatures.length), 0)).toBeLessThanOrEqual(5);
  });

  it("the rendered comment carries no host from the raw rows", () => {
    const text = renderFailureDigest(digest);
    for (const host of ["customer-site.io", "other-site.io"]) expect(text).not.toContain(host);
    expect(text).toContain("a-tool: 12 failed of 102");
    expect(text).toContain("target_blocked: 10");
  });
});

describe("delivery", () => {
  it("an info-severity bus message is formatted and labelled as info, not as an alert", async () => {
    const { formatBusMessage } = await import("./alert-bus.js");
    const msg = formatBusMessage({ subject: "Failure digest", body: "x", severity: "info" });
    expect(msg).toContain("[Strale INFO] Failure digest");
    expect(msg).not.toMatch(/WARNING|CRITICAL/);
  });
});

describe("normalizeErrorSignature — SDK errors that open with a bare status", () => {
  it("lifts the status from `400 {...}` instead of collapsing to a bare #", () => {
    const out = normalizeErrorSignature('400 {"type":"error","error":{"message":"anything"}}');
    expect(out).toContain("[HTTP 400]");
    expect(out).not.toContain("anything");
  });
});

it("a digest that lists failed calls is not a failed run of the job", async () => {
  const run = await observeJobOutcome(() => sendFailureDigest());
  expect(run.value).toEqual({ outcome: "delivered", failed_attempts: 3 });
  expect(run.failed).toBe(false);
});
