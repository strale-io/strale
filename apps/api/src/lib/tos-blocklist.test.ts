/**
 * Regression tests for the ToS blocklist (2026-08-05).
 *
 * Origin: `product-reviews-extract` took 31 x402 calls over 2026-07-20 →
 * 2026-08-05 and failed 28 of them, every one a `trustpilot.com/review/*` URL
 * returning HTTP 403. The capability was advertising Trustpilot in its own
 * description and error text while the sibling `trustpilot-score` capability
 * sat deactivated for that exact ToS reason, so callers were being steered
 * into a wall and retrying the same URL 3-4 times.
 *
 * The deeper defect: deactivating a *named* capability does not stop a
 * capability that accepts an arbitrary URL from reaching the same host.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import yaml from "js-yaml";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import {
  findProhibitedTarget,
  assertTargetAllowed,
  PROHIBITED_TARGETS,
  TOS_REFUSAL_MARKER,
} from "./tos-blocklist.js";
import { isUserInputError } from "./circuit-breaker.js";
// P2 (2026-08-12): the blocklist is enforced at the fetch layer itself, not
// only in capabilities that remember to call it — three had shipped ungated.
import { safeFetch } from "./safe-fetch.js";
import { fetchPage } from "../capabilities/lib/web-provider.js";

describe("findProhibitedTarget", () => {
  it("blocks the exact URL shape customers were retrying (the bug case)", () => {
    const hit = findProhibitedTarget("https://www.trustpilot.com/review/majority.co.uk");
    expect(hit?.site).toBe("Trustpilot");
  });

  it("blocks country subdomains, which callers also used", () => {
    // uk.trustpilot.com appeared in the same production window.
    expect(findProhibitedTarget("https://uk.trustpilot.com/review/imaanactive.co.uk")?.site).toBe(
      "Trustpilot",
    );
  });

  it("blocks a scheme-less host, since the executors prepend https://", () => {
    expect(findProhibitedTarget("trustpilot.com/review/stripe.com")?.site).toBe("Trustpilot");
  });

  it("blocks linkedin.com, which tech-stack-detect was fetching successfully", () => {
    expect(findProhibitedTarget("https://www.linkedin.com")?.site).toBe("LinkedIn");
    expect(findProhibitedTarget("https://www.linkedin.com/company/hygenco/")?.site).toBe("LinkedIn");
  });

  it("is case-insensitive on the host", () => {
    expect(findProhibitedTarget("https://WWW.TrustPilot.COM/review/x")?.site).toBe("Trustpilot");
  });

  it("does not block the sources that legitimately succeeded in production", () => {
    // These three completed in the same window and must keep working.
    expect(findProhibitedTarget("https://www.consumerlab.com/primaforce/")).toBeNull();
    expect(findProhibitedTarget("https://www.reviews.io/company-reviews/store/unilever")).toBeNull();
    expect(findProhibitedTarget("https://nutrigardens.tenereteam.com/")).toBeNull();
  });

  it("does not block a lookalike host that merely contains a blocked name", () => {
    expect(findProhibitedTarget("https://trustpilot.com.example.org/review/x")).toBeNull();
    expect(findProhibitedTarget("https://nottrustpilot.com/review/x")).toBeNull();
    expect(findProhibitedTarget("https://mylinkedin.com")).toBeNull();
  });

  it("scopes a path-limited rule to that path only", () => {
    // The ruling covers Google Search, not all of google.com.
    expect(findProhibitedTarget("https://www.google.com/search?q=shoes")?.site).toBe(
      "Google Search",
    );
    expect(findProhibitedTarget("https://www.google.com/")).toBeNull();
    expect(findProhibitedTarget("https://patents.google.com/patent/US123")?.site).toBe(
      "Google Patents",
    );
  });

  it("returns null for unparseable input rather than claiming a policy hit", () => {
    expect(findProhibitedTarget("")).toBeNull();
    expect(findProhibitedTarget("   ")).toBeNull();
    expect(findProhibitedTarget("http://")).toBeNull();
  });

  it("ignores a trailing dot on the hostname (FQDN form)", () => {
    expect(findProhibitedTarget("https://trustpilot.com./review/x")?.site).toBe("Trustpilot");
  });
});

describe("Reddit (DEC-20261023-A never lane, item 4)", () => {
  it("REGRESSION: blocks the commercial registry aggregators the rule names (never lane item 5)", () => {
    for (const url of ["https://www.allabolag.se/5560125790", "https://www.northdata.com/Acme", "https://www.northdata.de/Acme"]) {
      expect(() => assertTargetAllowed(url), url).toThrow(TOS_REFUSAL_MARKER);
    }
  });

  it("REGRESSION: blocks reddit.com, its subdomains and redd.it", () => {
    for (const url of [
      "https://www.reddit.com/user/acme/",
      "https://old.reddit.com/r/programming/",
      "reddit.com/r/x",
      "https://redd.it/abc123",
      "https://i.redd.it/x.png",
      "https://external-preview.redditmedia.com/x.jpg",
      "https://www.redditstatic.com/x.js",
    ]) {
      expect(findProhibitedTarget(url)?.site, url).toBe("Reddit");
    }
  });

  it("does not block lookalikes", () => {
    expect(findProhibitedTarget("https://notreddit.com/")).toBeNull();
    expect(findProhibitedTarget("https://reddit.com.example.org/")).toBeNull();
  });

  it("refuses through safeFetch's gate with the ToS marker", () => {
    expect(() => assertTargetAllowed("https://www.reddit.com/r/x")).toThrow(TOS_REFUSAL_MARKER);
  });
});

describe("Amazon, Ticketmaster and Equasis (DEC-20261221-B)", () => {
  it("REGRESSION: blocks Amazon's storefronts in every market and its short links", () => {
    for (const url of [
      "https://www.amazon.com/dp/B000000000",
      "amazon.com/s?k=kettle",
      "https://www.amazon.de/dp/B000000000",
      "https://www.amazon.co.uk/gp/product/B0",
      "https://www.amazon.co.jp/dp/B0",
      "https://www.amazon.com.au/dp/B0",
      "https://smile.amazon.com/dp/B0",
      "https://m.amazon.in/dp/B0",
      "https://amzn.to/3abcd",
      "https://amzn.eu/d/abc",
    ]) {
      expect(findProhibitedTarget(url)?.site, url).toBe("Amazon");
    }
  });

  it("leaves Amazon's documentation hosts and AWS storage alone", () => {
    for (const url of [
      "https://aws.amazon.com/s3/",
      "https://docs.aws.amazon.com/lambda/",
      "https://developer.amazon.com/docs",
      "https://bucket.s3.amazonaws.com/file.json",
      "https://notamazon.com/",
      "https://amazon.com.example.org/",
    ]) {
      expect(findProhibitedTarget(url), url).toBeNull();
    }
  });

  it("REGRESSION: blocks Ticketmaster in every market", () => {
    for (const url of [
      "https://www.ticketmaster.com/event/abc",
      "https://www.ticketmaster.co.uk/event/abc",
      "https://www.ticketmaster.de/event/abc",
      "ticketmaster.se",
    ]) {
      expect(findProhibitedTarget(url)?.site, url).toBe("Ticketmaster");
    }
    expect(findProhibitedTarget("https://ticketmaster.com.example.org/")).toBeNull();
    // Official API hosts stay reachable (DEC-20261023-A preferred lane).
    expect(findProhibitedTarget("https://app.ticketmaster.com/discovery/v2/events.json")).toBeNull();
    expect(findProhibitedTarget("https://developer.ticketmaster.com/products-and-docs/")).toBeNull();
    // Only those two exact hosts are exempt, not other labels or markets.
    for (const host of [
      "www.app.ticketmaster.com",
      "app.www.ticketmaster.com",
      "shop.app.ticketmaster.com",
      "app.ticketmaster.co.uk",
      "developer.ticketmaster.de",
      "apptest.ticketmaster.com",
    ]) {
      expect(findProhibitedTarget(`https://${host}/`)?.site).toBe("Ticketmaster");
    }
  });

  it("REGRESSION: blocks equasis.org", () => {
    expect(findProhibitedTarget("https://www.equasis.org/EquasisWeb/public/HomePage")?.site).toBe("Equasis");
    expect(() => assertTargetAllowed("https://www.equasis.org/")).toThrow(TOS_REFUSAL_MARKER);
  });
});

describe("assertTargetAllowed", () => {
  it("passes an allowed target through silently", () => {
    expect(() => assertTargetAllowed("https://www.consumerlab.com/primaforce/")).not.toThrow();
  });

  it("throws an actionable message: what, why, retry won't help, what to use", () => {
    let message = "";
    try {
      assertTargetAllowed("https://www.trustpilot.com/review/stripe.com");
    } catch (e) {
      message = (e as Error).message;
    }

    expect(message).toContain("Trustpilot");
    expect(message).toContain(TOS_REFUSAL_MARKER);
    expect(message).toMatch(/retrying .* will not succeed/i);
    expect(message).toContain("Reviews.io");
  });

  it("does not leak the internal decision id to callers", () => {
    let message = "";
    try {
      assertTargetAllowed("https://www.trustpilot.com/review/x");
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).not.toMatch(/DEC-\d/);
  });
});

describe("blocklist integrity", () => {
  it("every rule carries a governing decision and an alternative", () => {
    for (const rule of PROHIBITED_TARGETS) {
      expect(rule.decision, `${rule.host} missing decision`).toMatch(/^DEC-/);
      expect(rule.alternatives.length, `${rule.host} missing alternatives`).toBeGreaterThan(0);
      expect(rule.host).not.toMatch(/^https?:|\//);
    }
  });

  it("every thrown message carries the marker the circuit breaker matches on", () => {
    // If this drifts, a policy refusal starts counting as a capability
    // failure and a burst of blocked URLs trips the breaker for everyone.
    for (const rule of PROHIBITED_TARGETS) {
      // hostRe rules use `host` as a display placeholder, not a real
      // hostname — probe them with a representative concrete host instead.
      const host = rule.hostRe ? rule.testHost! : rule.host;
      const url = `https://${host}${rule.pathPrefix ?? "/"}`;
      expect(() => assertTargetAllowed(url), url).toThrow(TOS_REFUSAL_MARKER);
    }
  });

  it("the H-4 ruling covers Google ccTLDs, not just google.com (money-integrity 2026-08-12)", () => {
    for (const url of [
      "https://www.google.se/search?q=iphone&tbm=shop",
      "https://google.de/search?q=x",
      "https://www.google.co.uk/search?q=x",
    ]) {
      expect(() => assertTargetAllowed(url), url).toThrow(TOS_REFUSAL_MARKER);
    }
    // Non-search Google properties and lookalike hosts stay allowed.
    expect(() => assertTargetAllowed("https://www.google.se/maps")).not.toThrow();
    expect(() => assertTargetAllowed("https://notgoogle.se/search")).not.toThrow();
  });

  it("the circuit breaker actually classifies a refusal as user-input, not a fault", () => {
    // Cross-module guard: circuit-breaker.ts keeps its own copy of the marker
    // in USER_INPUT_ERROR_PATTERNS. Delete it there and this fails here —
    // which is the point, because the symptom in production would otherwise
    // be the capability tripping open for every caller.
    let message = "";
    try {
      assertTargetAllowed("https://www.trustpilot.com/review/stripe.com");
    } catch (e) {
      message = (e as Error).message;
    }
    expect(isUserInputError(message)).toBe(true);
  });
});


describe("fetch-layer enforcement", () => {
  it("safeFetch refuses a prohibited host before any network I/O", async () => {
    await expect(safeFetch("https://www.trustpilot.com/review/example.com"))
      .rejects.toThrow(TOS_REFUSAL_MARKER);
  });

  it("the rendering pipeline (fetchPage) refuses a prohibited host", async () => {
    await expect(fetchPage("https://www.glassdoor.com/Reviews/anything"))
      .rejects.toThrow(TOS_REFUSAL_MARKER);
  });

  it("scheme casing cannot bypass the gate (review H-1)", () => {
    // Case-sensitive startsWith("http") once made "HTTPS://" parse with
    // hostname "https", sailing past every enforcement point.
    for (const u of [
      "HTTPS://www.linkedin.com/company/foo",
      "HtTp://www.trustpilot.com/review/x",
      "https://WWW.LINKEDIN.COM/in/someone",
      "linkedin.com/in/someone",
    ]) {
      expect(() => assertTargetAllowed(u), u).toThrow(TOS_REFUSAL_MARKER);
    }
  });
});

describe("manifest test inputs never target a blocked site (DEC-20261221-B review)", () => {
  // When Amazon joined the list, two live tools still used Amazon pages as
  // their known-answer and health-check inputs, so every run of those
  // fixtures would have been refused. This keeps a new block from silently
  // breaking a tool's own tests.
  function urlsIn(value: unknown, out: string[]): string[] {
    if (typeof value === "string") {
      if (/^https?:\/\//i.test(value)) out.push(value);
    } else if (Array.isArray(value)) {
      for (const v of value) urlsIn(v, out);
    } else if (value && typeof value === "object") {
      for (const v of Object.values(value)) urlsIn(v, out);
    }
    return out;
  }

  it("no active manifest's test_fixtures input is a prohibited target", () => {
    // A capability on the DEACTIVATED list never runs, so its fixtures are
    // history (linkedin-url-validate was switched off for this very reason).
    const deactivated = getDeactivatedCapabilities();
    const dir = new URL("../../../../manifests/", import.meta.url);
    const hits: string[] = [];
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".yaml"))) {
      const m = yaml.load(readFileSync(new URL(name, dir), "utf8")) as { slug?: string; test_fixtures?: unknown } | null;
      if (m?.slug && deactivated.has(m.slug)) continue;
      for (const url of urlsIn(m?.test_fixtures, [])) {
        const rule = findProhibitedTarget(url);
        if (rule) hits.push(`${name}: ${url} (${rule.site})`);
      }
    }
    expect(hits).toEqual([]);
  });
});
