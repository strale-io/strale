/**
 * email-auth-check's MTA-STS policy file, through the real safeFetch and the
 * real robots.txt check. Only DNS and the socket layer (global fetch) are
 * replaced. What is at stake: the reason must name the host that failed. A
 * robots.txt that redirects elsewhere is not the policy host failing.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const zone = vi.hoisted(() => ({
  a: {} as Record<string, string>,
  txt: {} as Record<string, string>,
}));
const dnsModule = vi.hoisted(() => () => {
  const none = (name: string) => Object.assign(new Error(`query ENOTFOUND ${name}`), { code: "ENOTFOUND" });
  const resolveTxt = async (name: string) => { if (zone.txt[name] === undefined) throw none(name); return [[zone.txt[name]]]; };
  const resolve4 = async (name: string) => { if (zone.a[name] === undefined) throw none(name); return [zone.a[name]]; };
  const refuse = async (name: string) => { throw none(name); };
  class Resolver { resolveTxt = resolveTxt; cancel() {} }
  const all = { resolveTxt, resolve4, resolve6: refuse, resolveMx: refuse, Resolver };
  return { default: all, ...all };
});
vi.mock("node:dns/promises", dnsModule);
vi.mock("dns/promises", dnsModule);

import { getDirectExecutor } from "./index.js";
import "./email-auth-check.js";
import { __resetRobotsCacheForTests } from "../lib/robots-txt.js";

const POLICY = "version: STSv1\nmode: enforce\nmx: mail.example.com\nmax_age: 604800\n";
const HOST = "https://mta-sts.example.com";
let pages: Record<string, () => Response>;
let asked: string[];

const redirect = (location: string) => () => new Response(null, { status: 302, headers: { location } });
const text = (body: string) => () => new Response(body, { headers: { "content-type": "text/plain" } });

beforeEach(() => {
  __resetRobotsCacheForTests();
  zone.a = { "mta-sts.example.com": "93.184.215.14", "www.example.com": "93.184.215.14" };
  zone.txt = { "_mta-sts.example.com": "v=STSv1; id=1" };
  asked = [];
  pages = { [`${HOST}/.well-known/mta-sts.txt`]: text(POLICY) };
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = String(input);
    asked.push(url);
    const { hostname } = new URL(url);
    // What undici throws when the name does not resolve.
    if (zone.a[hostname] === undefined) {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND", syscall: "getaddrinfo", hostname }) });
    }
    return (pages[url] ?? (() => new Response("", { status: 404 })))();
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

async function mtaSts(): Promise<Record<string, unknown>> {
  return ((await getDirectExecutor("email-auth-check")!({ domain: "example.com" })).output as { mta_sts: Record<string, unknown> }).mta_sts;
}

it("[success] reads robots.txt, then the policy", async () => {
  expect(await mtaSts()).toMatchObject({ status: "present", mode: "enforce" });
  expect(asked).toEqual([`${HOST}/robots.txt`, `${HOST}/.well-known/mta-sts.txt`]);
});

it("[success] follows a robots.txt that redirects to a host that answers", async () => {
  pages[`${HOST}/robots.txt`] = redirect("https://www.example.com/robots.txt");
  pages["https://www.example.com/robots.txt"] = text("User-agent: *\nAllow: /\n");
  expect(await mtaSts()).toMatchObject({ status: "present" });
});

it("[not-found] a policy host with no address is an answer: there is no policy file", async () => {
  delete zone.a["mta-sts.example.com"];
  expect(await mtaSts()).toMatchObject({ status: "invalid", reason: "The policy host has no address in DNS, so there is no policy file." });
});

it.each([
  ["a name that does not exist", "https://gone.example.net/robots.txt", /robots\.txt redirects to a host that has no address in DNS/],
  ["a private address", "http://10.0.0.1/robots.txt", /robots\.txt redirects to an address that Strale does not read/],
  ["a name on a private address", "https://inside.example.net/robots.txt", /robots\.txt redirects to an address that Strale does not read/],
  ["a site Strale does not read", "https://www.linkedin.com/robots.txt", /robots\.txt redirects to an address that Strale does not read/],
])("[upstream-failure] a robots.txt that redirects to %s is not the policy host's failure", async (_name, location, reason) => {
  zone.a["inside.example.net"] = "10.0.0.2";
  pages[`${HOST}/robots.txt`] = redirect(location);
  const fact = await mtaSts();
  expect(fact).toMatchObject({ status: "could_not_check", mode: null });
  expect(fact.reason).toMatch(reason);
  expect(asked).not.toContain(`${HOST}/.well-known/mta-sts.txt`);
});

it("[upstream-failure] a policy host on a private address is never contacted", async () => {
  zone.a["mta-sts.example.com"] = "10.0.0.3";
  expect(await mtaSts()).toMatchObject({ status: "could_not_check", reason: expect.stringMatching(/policy host does not have a public address/) });
  expect(asked).toEqual([]);
});
