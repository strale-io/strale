/**
 * Tests for url-validator.ts (F-0-006 hardening).
 *
 * Covers the scheme-allowlist branch of `validateUrl`. The `isBlockedIp`
 * address ranges are covered by url-validator.cidr.test.ts.
 *
 * `validateUrl` for hostnames that need DNS resolution depends on the
 * live resolver and is not deterministic in CI — those cases belong in
 * safe-fetch.test.ts with a local HTTP server, not here.
 */

import { describe, it, expect } from "vitest";
import { validateUrl } from "./url-validator.js";

describe("validateUrl scheme allowlist (F-0-006)", () => {
  it("rejects file:// URLs", async () => {
    await expect(validateUrl("file:///etc/passwd")).rejects.toThrow(/scheme/i);
  });

  it("rejects gopher://", async () => {
    await expect(validateUrl("gopher://example.com/")).rejects.toThrow(/scheme/i);
  });

  it("rejects ftp://", async () => {
    await expect(validateUrl("ftp://example.com/")).rejects.toThrow(/scheme/i);
  });

  it("rejects javascript:", async () => {
    await expect(validateUrl("javascript:alert(1)")).rejects.toThrow(/scheme/i);
  });

  it("rejects data:", async () => {
    await expect(validateUrl("data:text/plain,hi")).rejects.toThrow(/scheme/i);
  });

  it("accepts http:// with a public-resolvable hostname", async () => {
    // example.com resolves to a public IP in every sane resolver.
    await expect(validateUrl("http://example.com/")).resolves.toBeUndefined();
  });

  it("accepts https:// with a public-resolvable hostname", async () => {
    await expect(validateUrl("https://example.com/")).resolves.toBeUndefined();
  });
});

describe("validateUrl direct-IP refusal (F-0-006)", () => {
  it("rejects a URL whose host is a literal loopback IP", async () => {
    await expect(validateUrl("http://127.0.0.1/")).rejects.toThrow(/restricted/);
  });

  it("rejects a URL whose host is a literal private IP", async () => {
    await expect(validateUrl("http://10.0.0.1/")).rejects.toThrow(/restricted/);
    await expect(validateUrl("http://192.168.1.1/")).rejects.toThrow(/restricted/);
  });

  it("rejects a URL whose host is the cloud metadata IP", async () => {
    await expect(validateUrl("http://169.254.169.254/latest/meta-data/"))
      .rejects.toThrow(/restricted/);
  });

  it("rejects a URL whose host is a carrier-grade NAT IP", async () => {
    await expect(validateUrl("http://100.64.1.1/")).rejects.toThrow(/restricted/);
  });

  it("rejects an IPv4-mapped IPv6 of a private range", async () => {
    // `new URL` requires the brackets for literal IPv6 hostnames.
    await expect(validateUrl("http://[::ffff:10.0.0.1]/")).rejects.toThrow(
      /restricted/,
    );
  });

  it("rejects .internal Railway hostnames", async () => {
    await expect(validateUrl("http://postgres.railway.internal:5432/"))
      .rejects.toThrow(/restricted/);
  });
});
