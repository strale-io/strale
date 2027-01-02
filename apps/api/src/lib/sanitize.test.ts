/**
 * Regression tests for failure-reason sanitization (2026-08-05).
 *
 * Origin: the ToS refusal shipped in PR #151 points callers at compliant
 * review platforms. Verified against production, the message came back as
 * "Supported review sources include [service], Feefo and Yotpo pages" — the
 * hostname stripper had eaten "Reviews.io", turning actionable guidance into
 * advice that names nothing.
 *
 * The stripper is doing its job (internal hostnames must not leak); it simply
 * cannot distinguish infrastructure from a vendor name we deliberately wrote.
 * Hence an explicit allowlist, and these tests pin both directions: authored
 * vendor names survive, real hostnames still get stripped.
 */

import { describe, it, expect } from "vitest";
import { readsLongValuesWithin } from "../test-support/long-values.js";
import { sanitizeFailureReason } from "./sanitize.js";
import { refusalDetails } from "./capability-refusal.js";
import { requireHost } from "./target-input.js";
import { getExecutor } from "../capabilities/index.js";
import "../capabilities/dns-lookup.js";

describe("sanitizeFailureReason — allowlisted vendor names", () => {
  it("keeps Reviews.io in the ToS refusal message (the bug case)", () => {
    const refusal =
      "Trustpilot is not a supported source: its Terms of Service prohibit automated access, " +
      "so Strale does not fetch it. Supported review sources include Reviews.io, Feefo and " +
      "Yotpo pages, and first-party product pages.";

    const out = sanitizeFailureReason(refusal);

    expect(out).toContain("Reviews.io");
    expect(out).not.toContain("[service]");
  });

  it("keeps the blocked site's own name so the caller knows what was refused", () => {
    expect(sanitizeFailureReason("trustpilot.com is not supported")).toContain("trustpilot.com");
    expect(sanitizeFailureReason("linkedin.com is not supported")).toContain("linkedin.com");
  });

  it("is case-insensitive about allowlisted names", () => {
    expect(sanitizeFailureReason("See REVIEWS.IO for details")).toContain("REVIEWS.IO");
  });
});

describe("sanitizeFailureReason — still strips what it should", () => {
  it("says nothing of a query of ours", () => {
    const out = sanitizeFailureReason('Failed query: update "transactions" set "status" = $1\nparams: completed,Anna Berg');
    expect(out).toBe("Our database did not answer");
    expect(sanitizeFailureReason(out)).toBe(out);
    expect(sanitizeFailureReason('Execution error: Failed query: select "email" from "users"\nparams: Anna Berg'))
      .toBe("Execution error: Our database did not answer");
  });
  it("strips an internal infrastructure hostname", () => {
    const out = sanitizeFailureReason("connect ECONNREFUSED chromium.railway.internal:8080");
    expect(out).not.toContain("chromium.railway.internal");
  });

  it("strips an arbitrary third-party hostname that is not allowlisted", () => {
    const out = sanitizeFailureReason("failed to reach api.some-vendor.example");
    expect(out).toContain("[service]");
    expect(out).not.toContain("api.some-vendor.example");
  });

  it("strips full URLs", () => {
    const out = sanitizeFailureReason("GET https://internal.example.com/secret?token=abc failed");
    expect(out).not.toContain("internal.example.com");
    expect(out).not.toContain("token=abc");
  });

  it("still keeps the pre-existing code-ish exemptions", () => {
    expect(sanitizeFailureReason("cannot read error.message")).toContain("error.message");
  });

  it("handles null and empty input", () => {
    expect(sanitizeFailureReason(null)).toBe("Unknown error");
    expect(sanitizeFailureReason("")).toBe("Unknown error");
  });
});

/**
 * The canned branches used to return a prefix nothing had stripped.
 *
 * `sanitizeFailureReason` short-circuits on a network error code or on
 * "fetch failed", keeping "everything before the first ` — `" so the caller
 * still knows which capability failed. That prefix is an authored capability
 * name by convention and arbitrary upstream text in fact, and it was carried
 * out of the function BEFORE any URL or hostname stripping ran.
 *
 * Note why the existing `ECONNREFUSED chromium.railway.internal:8080` case
 * above did not catch this: it has no ` — `, so the prefix is empty and the
 * hostname vanishes into the canned message rather than being stripped. The
 * leak needs a message that has both a prefix AND a network token — which is
 * also why it has never occurred in production.
 */
describe("sanitizeFailureReason — the canned branches redact their prefix", () => {
  it("does not leak a URL through the network-error branch", () => {
    const out = sanitizeFailureReason(
      "GET https://internal.example.com/x — getaddrinfo ENOTFOUND upstream",
    );
    expect(out).not.toContain("internal.example.com");
    expect(out).toContain("Service temporarily unreachable");
  });

  it("does not leak a bare hostname through the network-error branch", () => {
    const out = sanitizeFailureReason(
      "probe of chromium.railway.internal — ECONNRESET while reading",
    );
    expect(out).not.toContain("chromium.railway.internal");
    expect(out).toContain("Service temporarily unreachable");
  });

  it("does not leak through the `fetch failed` branch either", () => {
    const out = sanitizeFailureReason("GET https://10-2-3-4.internal/v1 — fetch failed");
    expect(out).not.toContain("10-2-3-4.internal");
    expect(out).toContain("External service temporarily unavailable");
  });

  it("does not leak a provider name through a canned branch", () => {
    const out = sanitizeFailureReason("Browserless session — ETIMEDOUT");
    expect(out).not.toContain("Browserless");
    expect(out).toContain("External web service");
  });

  it("still keeps an allowlisted vendor name in the prefix", () => {
    // Redacting the prefix must not undo the allowlist the file above exists
    // for: an authored product name is still authored copy in a prefix.
    const out = sanitizeFailureReason("Reviews.io lookup — ECONNREFUSED");
    expect(out).toContain("Reviews.io");
  });

  it("still keeps the capability name, which is the point of the prefix", () => {
    const out = sanitizeFailureReason("Header Security Check — getaddrinfo ENOTFOUND");
    expect(out).toBe("Header Security Check — Service temporarily unreachable");
  });

  it("does not change which branch fires", () => {
    // Detection runs on the pre-redaction text, so redacting first must not
    // move a message from one branch to another.
    expect(sanitizeFailureReason("x — ETIMEDOUT")).toContain("Service temporarily unreachable");
    expect(sanitizeFailureReason("x — fetch failed")).toContain(
      "External service temporarily unavailable",
    );
    expect(sanitizeFailureReason("x — something else entirely")).toBe(
      "x — something else entirely",
    );
  });
});

/**
 * Idempotence, which is now load-bearing rather than merely tidy.
 *
 * `lib/receipt/settle.ts` sanitises when it builds an execution receipt, and
 * the receipt's digest commits to the result. A message that sanitised
 * differently on a second application would make that digest depend on how
 * many times the function had run, which is not a commitment to anything.
 *
 * Two independent sources of non-idempotence existed, and the corpus below
 * covers both: a prefix escaping redaction (stripped on the second pass), and
 * the canned branches skipping the truncate tail (so an over-long prefix came
 * back whole once and truncated the next time).
 */
describe("sanitizeFailureReason — idempotent", () => {
  const CORPUS = [
    // The two historical non-idempotence sources.
    "GET https://internal.example.com/x — getaddrinfo ENOTFOUND upstream",
    "x".repeat(600) + " — ETIMEDOUT",
    // Every branch and every stripping rule.
    "fetch failed",
    "connect ECONNREFUSED chromium.railway.internal:8080",
    "Browserless returned 429",
    "upstream issue while reading api.some-vendor.example",
    "GET https://internal.example.com/secret?token=abc failed",
    "Reviews.io is a supported source",
    "cannot read error.message",
    "Header Security Check — getaddrinfo ENOTFOUND",
    "plain message with nothing to strip",
    "  collapses   whitespace  ",
    "y".repeat(499),
    "z".repeat(501),
    "",
  ];

  it.each(CORPUS)("sanitize(sanitize(x)) === sanitize(x) for %j", (input) => {
    const once = sanitizeFailureReason(input);
    expect(sanitizeFailureReason(once)).toBe(once);
  });

  it("bounds every output at 500 characters, on every path", () => {
    // The canned branches used to return without truncating.
    for (const input of CORPUS) {
      expect(sanitizeFailureReason(input).length).toBeLessThanOrEqual(500);
    }
  });
});

/**
 * Truncation used to cut mid-token, which made the function non-idempotent.
 *
 * By the time truncation runs, hostname replacement has already happened — so
 * the only hostname-shaped tokens still present are ALLOWLISTED ones. Split
 * one across the cut and the remnant stops matching the allowlist, so a second
 * application replaces it with "[service]" and the string changes.
 *
 * Pre-existing and unreachable in production (no message has an allowlisted
 * token straddling offset 497), but latent is not absent — which is the whole
 * lesson of #383.
 */
describe("sanitizeFailureReason — truncation cuts on a word boundary", () => {
  const STRADDLING = "P".repeat(485) + " error.message tail";

  it("is idempotent when truncation would have split an allowlisted token", () => {
    const once = sanitizeFailureReason(STRADDLING);
    expect(sanitizeFailureReason(once)).toBe(once);
  });

  it("leaves no partial allowlisted token at the cut", () => {
    const out = sanitizeFailureReason(STRADDLING);
    // "error.messa" and friends must not appear: either the whole token
    // survives, or none of it does.
    expect(/error\.mess(?!age)/.test(out)).toBe(false);
  });

  it("still bounds the output at 500 characters", () => {
    for (const input of [STRADDLING, "z".repeat(900), "word ".repeat(300)]) {
      expect(sanitizeFailureReason(input).length).toBeLessThanOrEqual(500);
    }
  });

  it("takes a hard cut when there is no space in the window", () => {
    const noSpaces = "q".repeat(900);
    expect(sanitizeFailureReason(noSpaces).length).toBe(500);
  });

  it("backs up only a little, not arbitrarily far", () => {
    // The previous version of this test fed a string with NO spaces, so
    // `lastSpace` was -1 and the backup branch never executed -- it asserted a
    // property it structurally could not observe, and the window could have
    // been widened to 400 with the suite green. Reviewer-found.
    //
    // This one has a space exactly at the far edge of the window and another
    // well inside it, so the cut has a real choice to make.
    const withSpaces = "w".repeat(470) + " " + "e".repeat(40);
    const out = sanitizeFailureReason(withSpaces);
    expect(out.length).toBeLessThanOrEqual(500);
    // It must not discard the whole 470-character head to reach an earlier space.
    expect(out.length).toBeGreaterThan(460);
  });
});

/**
 * The allowlist matched a SUBSTRING, which was a leak in its own right.
 *
 * `match.toLowerCase().includes(p)` let any hostname that merely CONTAINED an
 * allowlisted name through — so an internal host survived purely because of
 * what it happened to spell. It also removed the length bound the truncation
 * fix relies on: a surviving token was not capped at 18 characters after all.
 * Reviewer-found, both halves.
 */
describe("sanitizeFailureReason — the allowlist is anchored, not a substring", () => {
  it("redacts an internal hostname that merely CONTAINS an allowlisted name", () => {
    const out = sanitizeFailureReason("connect failed to mail.error.codeship.io");
    expect(out).not.toContain("codeship");
    expect(out).toContain("[service]");
  });

  it("still keeps an exact allowlisted name", () => {
    expect(sanitizeFailureReason("see Reviews.io for alternatives")).toContain("Reviews.io");
  });

  it("keeps a subdomain of an allowlisted name, which is still authored copy", () => {
    expect(sanitizeFailureReason("see www.reviews.io")).toContain("www.reviews.io");
  });

  it("is idempotent for a long token that contains an allowlisted name", () => {
    // With substring matching this survived truncation whole, then collapsed
    // to [service] on a second pass — the digest in lib/receipt/settle.ts
    // would have depended on how many times the function had run.
    const input = "A".repeat(464) + " zzzzzzzzzzzzzzzpatents.google.com " + "B".repeat(60);
    const once = sanitizeFailureReason(input);
    expect(sanitizeFailureReason(once)).toBe(once);
  });
});

/**
 * `No DNS records found for "[service]"` hid from the caller the domain they
 * had just asked about (Petter's brief of 2026-12-23). With the call, that one
 * host stays readable. Everything here that is masked must stay so.
 */
describe("sanitizeFailureReason — the caller's own host", () => {
  const refusal = (host: string) => `No DNS records found for "${host}". Domain may not exist.`;
  const schemaOf = (...fields: string[]) => ({ type: "object", properties: Object.fromEntries(fields.map((f) => [f, { type: "string" }])) });
  /** A call to a tool that declares exactly the fields it was sent. */
  const call = (input: object) => ({ input, inputSchema: schemaOf(...Object.keys(input)) });

  it.each<[string, Record<string, unknown>, string]>([
    ["a domain", { domain: "caller.test" }, "caller.test"],
    ["any case, port, path or trailing dot of it", { url: "HTTPS://www.Caller.test.:8443/a?b=c" }, "caller.test"],
    ["a www. they typed", { domain: "www.caller.test" }, "www.caller.test"],
    ["a deep subdomain", { domain: "a.b.shop.example.co.uk" }, "a.b.shop.example.co.uk"],
    ["the host of a URL with an @ in its path", { url: "https://caller.test/@team" }, "caller.test"],
    ["the domain of an email address", { email: "ops@caller.test" }, "caller.test"],
    ["the second of two domains", { domain1: "other.test", domain2: "caller.test" }, "caller.test"],
    ["a domain that is not ASCII", { domain: "m\u00fcnchen.example" }, "m\u00fcnchen.example"],
  ])("keeps %s", (_label, input, host) => {
    expect(sanitizeFailureReason(refusal(host), call(input))).toBe(refusal(host));
    expect(sanitizeFailureReason(refusal(host))).toContain("[service]");
  });

  it("knows every field our tools declare for a host, by its name", () => {
    for (const field of ["url", "domain", "host", "website", "site", "email", "image_url", "pdf_url", "company_domain", "exclude_own_domain"]) {
      expect(sanitizeFailureReason(refusal("caller.test"), call({ [field]: "caller.test" })), field).toBe(refusal("caller.test"));
    }
  });

  it.each<[string, string, object]>([
    ["another host", "api.vendor.test", { domain: "caller.test" }],
    ["a subdomain of it", "db.caller.test", { domain: "caller.test" }],
    ["its parent", "caller.test", { domain: "shop.caller.test" }],
    ["a www. they did not type", "www.caller.test", { domain: "caller.test" }],
    ["a longer name that starts with it", "caller.test.internal", { domain: "caller.test" }],
    ["a longer label that ends with it", "my-caller.test", { domain: "caller.test" }],
    ["a host they only quoted inside a text", "api.vendor.test", { url: "is api.vendor.test up?" }],
    ["a host in a field that does not hold one", "api.vendor.test", { text: "api.vendor.test", task: "api.vendor.test", company_name: "api.vendor.test" }],
    ["the user name of a URL", "api.vendor.test", { url: "https://api.vendor.test@caller.test/" }],
    ["the user name of an email address", "api.vendor.test", { email: "api.vendor.test@caller.test" }],
    ["a longer name with a letter that is not ASCII", "\u00fccaller.test", { domain: "caller.test" }],
    ["a host inside a nested value", "api.vendor.test", { url: { host: "api.vendor.test" } }],
  ])("still masks %s", (_label, host, input) => {
    const out = sanitizeFailureReason(refusal(host), call(input));
    expect(out).toContain("[service]");
    expect(out).not.toContain(host);
  });

  it.each([
    "postgres.railway.internal", "containers-us-west-1.railway.rlwy.net", "db.proxy.rlwy.net",
    "api.default.svc", "redis.default.svc.cluster.local", "redis.default", "redis.default.svc.cluster", "web.pod",
    "api.service.consul", "host.docker", "wiki.intra", "wiki.intranet", "nas.home.arpa", "printer.lan", "ad.corp", "db.localhost",
    "process.argv", "process.pid.toString", "response.status", "err.stack", "index.js", "settle.ts", "package.json",
  ])("still masks %s, which is no public site, even if they typed it", (host) => {
    const out = sanitizeFailureReason(refusal(host), call({ domain: host }));
    expect(out).toContain("[service]");
    expect(out).not.toContain(host);
  });

  it.each([
    ["the tool does not declare the field", { input: { domain: "other.test", url: "caller.test" }, inputSchema: schemaOf("domain") }],
    ["the tool declares no fields", { input: { domain: "caller.test" }, inputSchema: { type: "object" } }],
    ["the tool's schema is not known", { input: { domain: "caller.test" }, inputSchema: null }],
    ["the input is not an object", { input: "caller.test", inputSchema: schemaOf("domain") }],
    ["the input is empty", { input: null, inputSchema: schemaOf("domain") }],
    ["the field is not the input's own", { input: Object.create({ domain: "caller.test" }), inputSchema: schemaOf("domain") }],
  ])("masks the host when %s", (_label, sent) => {
    expect(sanitizeFailureReason(refusal("caller.test"), sent)).toBe(refusal("[service]"));
  });

  it("masks the same way as without a call around the caller's host", () => {
    const raw = "GET https://api.vendor.test/v1?key=abc for caller.test via proxy.other.test (ops@caller.test) failed";
    expect(sanitizeFailureReason(raw, call({ domain: "caller.test" }))).toBe("GET [service] for caller.test via [service] (ops@[service]) failed");
  });

  it("does not let their host carry a network error past the canned text", () => {
    expect(sanitizeFailureReason("getaddrinfo ENOTFOUND caller.test", call({ domain: "caller.test" }))).toBe("Service temporarily unreachable");
  });

  // Counted, not timed: the number of looks is the guarantee.
  describe("looks at a fixed number of fields", () => {
    const counted = (input: Record<string, unknown>) => {
      const read = new Set<string>();
      const listed = { times: 0 };
      const proxy = new Proxy(input, {
        get: (target, field) => { read.add(String(field)); return Reflect.get(target, field); },
        ownKeys: (target) => { listed.times++; return Reflect.ownKeys(target); },
      });
      return { proxy, read, listed };
    };

    it("only the declared ones, however many the caller sent, wherever the one that counts stands", () => {
      const extras = Object.fromEntries(Array.from({ length: 40_000 }, (_, i) => [`url${i}`, `h${i}.vendor.test`]));
      const { proxy, read, listed } = counted({ ...extras, domain: "caller.test" });
      expect(sanitizeFailureReason(refusal("caller.test"), { input: proxy, inputSchema: schemaOf("domain", "name") })).toBe(refusal("caller.test"));
      expect([...read]).toEqual(["domain"]);
      expect(listed.times).toBe(0);
    });

    it("at most sixteen, for a tool that declares more", () => {
      const names = Array.from({ length: 40 }, (_, i) => `f${i}_url`);
      const { proxy, read } = counted(Object.fromEntries(names.map((name) => [name, "other.test"])));
      sanitizeFailureReason(refusal("caller.test"), { input: proxy, inputSchema: schemaOf(...names) });
      expect(read.size).toBe(16);
    });

    it("none when the message names no host", () => {
      const { proxy, read } = counted({ domain: "caller.test" });
      expect(sanitizeFailureReason("Nothing to show here", { input: proxy, inputSchema: schemaOf("domain") })).toBe("Nothing to show here");
      expect(read.size).toBe(0);
    });

    it("and skips a value too long to be one address", () => {
      expect(sanitizeFailureReason(refusal("caller.test"), call({ url: `https://caller.test/${"a".repeat(2048)}` }))).toBe(refusal("[service]"));
    });
  });

  it("is idempotent and bounded, wherever the cut falls", () => {
    const host = `${"long-label.".repeat(8)}caller.test`;
    for (let pad = 380; pad < 505; pad++) {
      for (const gap of [" ", "("]) {
        const once = sanitizeFailureReason(`${"x".repeat(pad)}${gap}${host}) and more text after it`.repeat(2), call({ domain: host }));
        expect(once.length).toBeLessThanOrEqual(500);
        expect(sanitizeFailureReason(once, call({ domain: host }))).toBe(once);
      }
    }
  });
});

describe("sanitizeFailureReason removes stack frames", () => {
  it.each([
    ["one frame", "Bad input\n    at parse (/app/src/a.ts:1:2)", "Bad input"],
    ["several frames", "Bad input\n    at Object.parse (/app/a.ts:1:2)\n    at async.run (/app/b.ts:3:4)", "Bad input"],
    ["text after a frame", "Bad input at parse (a.ts:1) for this row", "Bad input for this row"],
    ["up to the first closing bracket", "Bad input at parse (a (b) c) end", "Bad input c) end"],
    ["not a bracket closed on a later line", "Bad input at parse (a\nb) end", "Bad input at parse (a b) end"],
    ["a frame after an unclosed one", "Bad at one (a\n at two (b) end", "Bad at one (a end"],
    ["not the word at in a sentence", "Send it at noon, at most 5 rows (or fewer)", "Send it at noon, at most 5 rows (or fewer)"],
  ])("%s", (_label, raw, want) => expect(sanitizeFailureReason(raw)).toBe(want));

  it("answers long messages within the time budget", async () => {
    const parts = ["", " at x(", " at x (y", "\n at x(y)", " at "];
    for (const part of parts) {
      expect(await readsLongValuesWithin(5_000, 20_000, (value) => sanitizeFailureReason(part.repeat(4_000) + value))).toBe(true);
    }
  }, 300_000);
});

/**
 * Our own refusals name example.com as the thing to send, and the caller read
 * "'domain' must be a hostname such as [service]."
 */
describe("sanitizeFailureReason — the documentation domains", () => {
  it.each<[string, () => unknown]>([
    ["requireHost", () => requireHost("")],
    ["dns-lookup", () => getExecutor("dns-lookup")!({ domain: "not a domain" })],
  ])("a refusal of %s reaches the caller as it was written", async (_label, refuse) => {
    const refusal = await Promise.resolve().then(refuse).then(() => null, (error: Error) => error);
    const raw = `${refusal!.message} ${refusalDetails(refusal)!.fix}`;
    expect(raw).toContain("example.com");
    expect(sanitizeFailureReason(raw)).toBe(raw);
  });

  it.each(["example.com", "example.org", "example.net", "www.example.com", "a.b.shop.example.org", "person@example.com", "EXAMPLE.com."])("%s stays readable", (name) => {
    expect(sanitizeFailureReason(`Send it as ${name}`)).toBe(`Send it as ${name}`);
  });

  it.each(["myexample.com", "example.com.vendor.test", "example.com.internal", "example.co", "example.dev", "person@vendor.test", "\u00fcexample.com"])("%s is masked as before", (name) => {
    const out = sanitizeFailureReason(`Answer from ${name}`);
    expect(out).toContain("[service]");
    expect(out).not.toContain(name);
  });

  it("a name before the @ of a documentation address is still masked", () => {
    expect(sanitizeFailureReason("Refused by api.vendor.test@example.com")).toBe("Refused by [service]@example.com");
  });

  it("a cut at the length limit never leaves half a name", () => {
    const text = `${"x ".repeat(230)}${"long-label.".repeat(8)}example.com and more ${"y ".repeat(60)}`;
    const once = sanitizeFailureReason(text);
    expect(once).not.toContain("long-label");
    expect(sanitizeFailureReason(once)).toBe(once);
  });
});
