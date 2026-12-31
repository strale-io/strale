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

const BROWSERLESS_LAUNCH_ARGS = [
  "--no-sandbox",
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disable-setuid-sandbox",
] as const;

const LAUNCH_QUERY_PARAM =
  "launch=" +
  Buffer.from(JSON.stringify({ args: BROWSERLESS_LAUNCH_ARGS })).toString("base64");

export { BROWSERLESS_LAUNCH_ARGS, LAUNCH_QUERY_PARAM };

/**
 * Build a Browserless v2 request URL with token auth + launch args.
 * `path` includes the leading slash (e.g. `/content`).
 */
export function buildBrowserlessRequestUrl(
  baseUrl: string,
  path: string,
  token: string,
): string {
  return `${baseUrl}${path}?token=${encodeURIComponent(token)}&${LAUNCH_QUERY_PARAM}`;
}

/**
 * Hosts the browser must never connect to in a session of its own: Railway's
 * private network, the browser's own machine, and private addresses written
 * out as numbers. The per-request checks judge what the measured page loads;
 * this also holds for connections those checks are not asked about.
 *
 * The browser has already turned every spelling of an IPv4 address into its
 * dotted form when it applies these, to the host and then to `host:port`; `?`
 * is zero or one character. The three one-number ranges end in at most three
 * characters, the last a digit, which no ordinary host name does, with its
 * port or without: 10.example.com and 10.cdn.example.com still load.
 */
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const PRIVATE_HOSTS = [
  "*.internal",
  "localhost",
  "*.localhost",
  ...[0, 10, 127].flatMap((first) => numbers(0, 9).map((last) => `${first}.???.???.??${last}`)),
  ...numbers(64, 127).map((second) => `100.${second}.*.*`),
  "169.254.*.*",
  ...numbers(16, 31).map((second) => `172.${second}.*.*`),
  "192.168.*.*",
  "*:*:*", // every IPv6 address
];
const PRIVATE_NAME_RULES = `--host-resolver-rules=${PRIVATE_HOSTS.map((host) => `MAP ${host} ~NOTFOUND`).join(",")}`;

/**
 * The WebSocket address of one browser session (page-speed-test drives
 * Lighthouse over it). `timeoutMs` is the session's own limit, which the
 * service otherwise sets itself. Browserless v1, which production runs, reads
 * Chrome flags as `--flag=value` parameters; v2 reads the `launch` JSON.
 */
export function buildBrowserlessSocketUrl(baseUrl: string, token: string, timeoutMs: number): string {
  const socket = new URL(baseUrl);
  socket.protocol = socket.protocol === "https:" ? "wss:" : "ws:";
  const args = [...BROWSERLESS_LAUNCH_ARGS, PRIVATE_NAME_RULES];
  const params = [
    `token=${encodeURIComponent(token)}`,
    `timeout=${Math.ceil(timeoutMs)}`,
    `launch=${encodeURIComponent(Buffer.from(JSON.stringify({ args })).toString("base64"))}`,
    ...args.map((arg) => {
      const [flag, ...value] = arg.split("=");
      return value.length > 0 ? `${flag}=${encodeURIComponent(value.join("="))}` : flag;
    }),
  ];
  return `${socket.toString()}?${params.join("&")}`;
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
