/**
 * No test reaches the network. Names come from the table in site.ts, pages from
 * its small web site, and anything else fails as it would for a dead host.
 */
import { beforeEach, vi } from "vitest";
import { addressesOf, answer, requests } from "./site.js";

const { failure, names } = vi.hoisted(() => {
  const failure = (code: string) => Object.assign(new Error(code), { code });
  return {
    failure,
    /** Node's name lookups, answered from the table. */
    names: async () => {
      const { addressesOf } = await import("./site.js");
      const resolve4 = async (host: string) => {
        const found = addressesOf(host);
        if (!found) throw failure("ENOTFOUND");
        return found;
      };
      const none = async () => { throw failure("ENODATA"); };
      const lookup = async (host: string, options?: { all?: boolean }) => {
        const list = (await resolve4(host)).map((address) => ({ address, family: 4 }));
        return options?.all ? list : list[0];
      };
      class Resolver {
        cancel() {}
        resolve6 = async (host: string) => { await resolve4(host); return none(); };
      }
      const stand = { Resolver, resolve4, lookup, resolve6: none, resolveMx: none, resolveTxt: none, resolveNs: none, resolveCname: none };
      return { ...stand, default: stand };
    },
  };
});

// The shared code uses both spellings.
vi.mock("dns/promises", names);
vi.mock("node:dns/promises", names);

// These open connections of their own.
vi.mock("../core/certificate.js", () => ({
  openConnection: async (host: string, port: number) => {
    if (!addressesOf(host)) throw failure("ENOTFOUND");
    if (port === 81) throw failure("ECONNREFUSED");
  },
  readCertificate: async (host: string) => {
    if (!addressesOf(host)) throw failure("ENOTFOUND");
    const problem = host === "expired.example" ? "CERT_HAS_EXPIRED" : null;
    return { valid: !problem, problem, issuer: "Test CA", issued_to: host, valid_from: "2026-12-01T00:00:00.000Z", valid_to: "2027-12-01T00:00:00.000Z", days_left: 300, protocol: "TLSv1.3" };
  },
}));

beforeEach(() => {
  requests.length = 0;
  vi.stubGlobal("fetch", answer);
});
