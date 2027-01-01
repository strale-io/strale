/**
 * Browserless v2 ignores the `LAUNCH_ARGS` env var — it's listed in the
 * `deprecatedConfig` enum and silently dropped at process start with a
 * deprecation warning. Chrome flags MUST be passed per-request via the
 * `?launch=<base64 JSON>` query parameter on every Browserless API call.
 *
 * See https://github.com/browserless/browserless/blob/main/src/config.ts
 * (search `deprecatedConfig`) — confirmed during 2026-05-04 chromium-
 * service repair when the Railway-hosted instance was discovered to be
 * crash-looping on every Chrome launch.
 *
 * Without `--no-sandbox` + `--disable-dev-shm-usage`, Chrome on Railway
 * containers crashes during startup reading
 * `/sys/devices/system/cpu/cpu0/cpufreq/scaling_max_freq` and then
 * triggers `pthread_create: Resource temporarily unavailable` (EAGAIN)
 * on every request. Both failure modes were documented in
 * `apps/api/railway-config.md` against Browserless v1's env-var
 * pass-through; v2 dropped that mechanism but the docs were never
 * updated.
 *
 * The hosted service (`production-sfo.browserless.io`) tolerates these
 * defaults because its container runtime exposes the cpufreq files;
 * the failure is specific to Railway's containerd runtime, which
 * doesn't.
 */

import { BLOCKED_NETWORKS } from "./blocked-networks.js";

const BROWSERLESS_LAUNCH_ARGS = [
  "--no-sandbox",
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disable-setuid-sandbox",
] as const;

/**
 * One set of page-loading rules for every browser tool. The checks on our side
 * (url-validator.ts) judge the address a caller names; these flags have the
 * browser check everything a page loads afterwards against the same ranges
 * before it connects, redirects and sockets included. A second check at
 * connection time is planned.
 *
 * Every address of the browser service is built below with the flags in it.
 * browserlessFetch refuses any other, and browser-page-rules.test.ts fails on
 * a source file that uses the service's address in another way.
 */

/**
 * Names and written-out addresses the browser does not look up: Railway's
 * private network, its own machine, private IPv4 addresses, and every IPv6
 * address. A public page whose address is a written-out IPv6 address is
 * therefore refused too; one with a name that has an IPv6 address is not.
 *
 * The browser has already turned every spelling of an IPv4 address into its
 * dotted form when it applies these, to the host and then to `host:port`; `?`
 * is zero or one character. The three one-number ranges end in at most three
 * characters, the last a digit, which no ordinary host name does, with its
 * port or without: 10.example.com and 10.cdn.example.com still load.
 */
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const PRIVATE_HOSTS = [
  ...["*.internal", "localhost", "*.localhost"].flatMap((name) => [name, `${name}.`]), // a name may end in a dot
  ...[0, 10, 127].flatMap((first) => numbers(0, 9).map((last) => `${first}.???.???.??${last}`)),
  ...numbers(64, 127).map((second) => `100.${second}.*.*`),
  "169.254.*.*",
  ...numbers(16, 31).map((second) => `172.${second}.*.*`),
  "192.168.*.*",
  "*:*:*", // every IPv6 address written out, public ones included
];
const PRIVATE_NAME_RULES = `--host-resolver-rules=${PRIVATE_HOSTS.map((host) => `MAP ${host} ~NOTFOUND`).join(",")}`;

/**
 * The rules above go by name. This goes by address, before the connection is
 * made: the browser runs it for its requests and sockets, looks the host up,
 * and when an address it finds is not on the public internet it uses a proxy
 * that does not exist (an address the rules above refuse), so that request
 * fails. A host that cannot be looked up, or a name without a dot, fails the
 * same way. It is not a check of the connection itself.
 *
 * Only Chrome's full headless mode runs it (`headless=new`); the older one,
 * the service's default, ignores it.
 */
const ADDRESS_SCRIPT = `function FindProxyForURL(url, host) {
  var no = "PROXY 0.0.0.0:1", nets = ${JSON.stringify(BLOCKED_NETWORKS)};
  function v6(s) { return s.indexOf(":") >= 0; }
  if (isPlainHostName(host) && !v6(host)) return no;
  var found = dnsResolveEx(host);
  if (!found) return no;
  found = found.split(";");
  for (var i = 0; i < found.length; i++)
    for (var j = 0; j < nets.length; j++)
      if (v6(found[i]) === v6(nets[j]) && isInNetEx(found[i], nets[j])) return no;
  return "DIRECT";
}`;
const ADDRESS_RULES = `--proxy-pac-url=data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(ADDRESS_SCRIPT).toString("base64")}`;

/**
 * How Chrome words a host it could not look up, or that the rules above
 * refuse. It names the address it was first given, also when it was a redirect
 * that failed.
 */
export const HOST_NOT_FOUND_RE = /net::ERR_(?:NAME_NOT_RESOLVED|PROXY_CONNECTION_FAILED|TUNNEL_CONNECTION_FAILED)/;

/** Keeps live-call traffic (WebRTC) off UDP, where the rules above do not apply; over TCP they do. */
const LIVE_CALL_RULES = "--webrtc-ip-handling-policy=disable_non_proxied_udp";

/** The flags that carry the rules; every browser session starts with them. */
export const PAGE_LOADING_RULES: readonly string[] = [PRIVATE_NAME_RULES, ADDRESS_RULES, LIVE_CALL_RULES];

/**
 * The browser settings of a service address. Browserless v1, which production
 * runs, reads Chrome flags as `--flag=value` parameters and ignores `launch`;
 * v2 reads the `launch` JSON.
 */
const LAUNCH_ARGS = [...BROWSERLESS_LAUNCH_ARGS, ...PAGE_LOADING_RULES];
const LAUNCH_PARAMS = [
  "headless=new",
  `launch=${encodeURIComponent(Buffer.from(JSON.stringify({ args: LAUNCH_ARGS })).toString("base64"))}`,
  ...LAUNCH_ARGS.map((arg) => {
    const at = arg.indexOf("=");
    return at < 0 ? arg : `${arg.slice(0, at)}=${encodeURIComponent(arg.slice(at + 1))}`;
  }),
].join("&");

export { BROWSERLESS_LAUNCH_ARGS };

/**
 * Build a Browserless request URL with token auth, launch flags and the
 * page-loading rules. `path` includes the leading slash (e.g. `/content`).
 */
export function buildBrowserlessRequestUrl(
  baseUrl: string,
  path: string,
  token: string,
): string {
  return `${baseUrl}${path}?token=${encodeURIComponent(token)}&${LAUNCH_PARAMS}`;
}

/**
 * The WebSocket address of one browser session (page-speed-test drives
 * Lighthouse over it). `timeoutMs` is the session's own limit, which the
 * service otherwise sets itself.
 */
export function buildBrowserlessSocketUrl(baseUrl: string, token: string, timeoutMs: number): string {
  const socket = new URL(baseUrl);
  socket.protocol = socket.protocol === "https:" ? "wss:" : "ws:";
  return `${socket.toString()}?token=${encodeURIComponent(token)}&timeout=${Math.ceil(timeoutMs)}&${LAUNCH_PARAMS}`;
}

/** Refuse an address of the browser service that is not exactly as built above. */
export function assertPageLoadingRules(address: string | URL): void {
  const settings = /^[^?#]+\?token=[^&#]*&(?:timeout=\d+&)?(.*)$/s.exec(String(address))?.[1];
  if (settings !== LAUNCH_PARAMS) {
    throw new Error("Build browser service addresses with buildBrowserlessRequestUrl or buildBrowserlessSocketUrl (lib/browserless-launch.ts).");
  }
}

/**
 * Redact the `token=` query value from a Browserless URL. Used by the
 * chromium-health probe to log the wire-shape (host, path, launch payload)
 * without leaking the API key into log sinks. Case-insensitive so future
 * callers passing URLs from libraries / redirects that capitalise the
 * param don't silently fail to redact.
 */
export function stripToken(url: string): string {
  return url.replace(/([?&])(token)=[^&]*/gi, "$1$2=<redacted>");
}
