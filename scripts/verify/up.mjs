// Starts a throwaway, local-only Strale: its own Postgres cluster, the API and the built website.
// See docs/VERIFY.md. Every `up` starts from an empty database. Nothing from your shell or a .env
// file reaches the app, and every Node process it starts is cut off from the network (no-outbound.mjs).
//   node scripts/verify/up.mjs [--no-web] [--state DIR] [--db-port N] [--api-port N] [--web-port N] [--pg-bin DIR]
//   node scripts/verify/up.mjs --stop [--state DIR]
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { delimiter, dirname, resolve } from "node:path";
import { parseArgs } from "node:util";

const root = resolve(import.meta.dirname, "../..");
const { values: o } = parseArgs({
  options: {
    stop: { type: "boolean" }, "no-web": { type: "boolean" }, "pg-bin": { type: "string" },
    state: { type: "string", default: "/tmp/strale-verify" }, "db-port": { type: "string", default: "55471" },
    "api-port": { type: "string", default: "3471" }, "web-port": { type: "string", default: "4471" },
  },
});
const state = resolve(o.state);
const pgData = resolve(state, "pg");
const pidFile = resolve(state, "run.json");
// Proof that this script made the folder: without it, nothing in there is deleted or stopped.
const marker = resolve(state, "made-by-strale-verify");
const pgBin = o["pg-bin"] ?? defaultPgBin();

function defaultPgBin() {
  const base = "/usr/lib/postgresql";
  const newest = existsSync(base) ? readdirSync(base).sort((a, b) => b - a)[0] : null;
  return newest ? `${base}/${newest}/bin` : "";
}
// initdb and postgres refuse to run as root, so root hands them to the postgres user.
const asRoot = process.getuid?.() === 0;
function pg(tool, args) {
  const bin = resolve(pgBin, tool);
  const [cmd, argv] = asRoot ? ["runuser", ["-u", "postgres", "--", bin, ...args]] : [bin, args];
  execFileSync(cmd, argv, { stdio: ["ignore", "ignore", "inherit"], cwd: "/" });
}
const alive = (pid) => {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").some((arg) => arg.startsWith(`${root}/`));
  } catch {
    return false;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listening = (port) =>
  new Promise((done) => {
    const s = net.connect({ host: "127.0.0.1", port: Number(port) });
    s.once("connect", () => (s.destroy(), done(true)));
    s.once("error", () => done(false));
  });

// Everything served leads its own process group; a pid that does not is somebody else's.
const signal = (pid, name) => {
  try {
    return process.kill(-pid, name);
  } catch {
    return false;
  }
};
function recorded() {
  try {
    return JSON.parse(readFileSync(pidFile, "utf8")).pids.filter((pid) => Number.isInteger(pid) && pid > 1);
  } catch {
    console.error(`${pidFile} is unreadable: the app may still run, look for it by its ports.`);
    return [];
  }
}

async function stop() {
  if (!existsSync(marker)) return console.log(`nothing started by this script in ${state}`);
  if (existsSync(pidFile)) {
    for (const pid of recorded()) {
      // Only a process that is still one of ours: a pid can be reused.
      if (!alive(pid) || !signal(pid, "SIGTERM")) continue;
      for (let i = 0; i < 100 && alive(pid); i++) await sleep(100);
      if (alive(pid)) signal(pid, "SIGKILL");
    }
    rmSync(pidFile);
  }
  if (existsSync(resolve(pgData, "postmaster.pid"))) pg("pg_ctl", ["-D", pgData, "-m", "fast", "stop"]);
  console.log("stopped");
}

if (o.stop) {
  await stop();
  process.exit(0);
}

for (const dir of [".", "apps/api", "apps/web"]) {
  const f = readdirSync(resolve(root, dir)).find((n) => /^\.env(\.|$)/.test(n) && !/\.(example|template|test)$/.test(n));
  if (f) throw new Error(`${dir}/${f} could be loaded by the app. Run from a checkout without it.`);
}
if (existsSync(state) && readdirSync(state).length && !existsSync(marker)) throw new Error(`${state} holds files this script did not make; choose another --state.`);
if (!pgBin) throw new Error("No Postgres server binaries found; pass --pg-bin <dir with initdb>.");
if (existsSync(pidFile) || existsSync(resolve(pgData, "postmaster.pid"))) throw new Error(`Already started from ${state}: run --stop first.`);
const innerPort = String(Number(o["api-port"]) + 1); // the API itself; --api-port is the edge in front of it
const ports = [o["db-port"], o["api-port"], innerPort, ...(o["no-web"] ? [] : [o["web-port"]])];
for (const port of ports) {
  if (await listening(port)) throw new Error(`Port ${port} is taken; choose another. Nothing was stopped.`);
}

const apiUrl = `http://127.0.0.1:${o["api-port"]}`;
const webUrl = `http://127.0.0.1:${o["web-port"]}`;
const dbUrl = `postgresql://postgres@127.0.0.1:${o["db-port"]}/strale_verify_test`;
const home = resolve(state, "home");
mkdirSync(home, { recursive: true });
writeFileSync(marker, "");
rmSync(pgData, { recursive: true, force: true });
mkdirSync(pgData);
if (asRoot) execFileSync("chown", ["postgres", pgData]);
chmodSync(state, 0o755);

// The whole environment of every child: nothing is inherited from the caller.
const noOutbound = resolve(root, "scripts/verify/no-outbound.mjs");
const base = {
  // In the environment too, so that tools, child processes and workers get it.
  NODE_OPTIONS: `--import="${noOutbound}"`,
  PATH: [dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"].join(delimiter),
  HOME: home,
  ASTRO_TELEMETRY_DISABLED: "1",
};
const api = {
  ...base,
  DATABASE_URL: dbUrl,
  DATABASE_URL_TEST: dbUrl,
  AUDIT_HMAC_SECRET: randomBytes(32).toString("hex"),
  FRONTEND_URL: webUrl,
  API_BASE_URL: apiUrl,
  STRALE_BASE_URL: apiUrl,
  PORT: innerPort,
  // A burn address on the test network and a facilitator that is not there: quotes work, no payment can.
  X402_WALLET_ADDRESS: "0x000000000000000000000000000000000000dEaD",
  X402_NETWORK: "base-sepolia",
  X402_FACILITATOR: "legacy",
  X402_FACILITATOR_URL: "http://127.0.0.1:9",
};
const edge = resolve(root, "scripts/verify/edge.mjs");
const guard = ["--import", noOutbound];
const bin = (name) => resolve(root, "node_modules/.bin", name);
const run = (argv, cwd, env = api, out = "inherit") => execFileSync(process.execPath, [...guard, ...argv], { cwd, env, stdio: ["ignore", out, "inherit"] });
const pids = [];
function serve(name, argv, cwd, env) {
  const log = openSync(resolve(state, `${name}.log`), "w");
  const child = spawn(process.execPath, [...guard, ...argv], { cwd, env, detached: true, stdio: ["ignore", log, log] });
  child.unref();
  pids.push(child.pid);
  writeFileSync(pidFile, JSON.stringify({ pids }));
  return child;
}
async function ready(name, child, url) {
  for (let i = 0; i < 240; i++) {
    if (child.exitCode !== null) break;
    if ((await fetch(url).catch(() => null))?.ok) return;
    await sleep(500);
  }
  throw new Error(`${name} did not answer ${url}; see ${resolve(state, `${name}.log`)}`);
}

const started = Date.now();
try {
  pg("initdb", ["-D", pgData, "-U", "postgres", "-A", "trust", "-E", "UTF8"]);
  pg("pg_ctl", ["-D", pgData, "-l", resolve(pgData, "server.log"), "-w", "-o", `-p ${o["db-port"]} -c listen_addresses=127.0.0.1 -c unix_socket_directories=`, "start"]);
  pg("createdb", ["-h", "127.0.0.1", "-p", o["db-port"], "-U", "postgres", "strale_verify_test"]);

  const apiDir = resolve(root, "apps/api");
  run([resolve(root, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.json"], resolve(root, "packages/mcp-server"));
  run(["scripts/assert-disposable-test-db.mjs"], apiDir);
  execFileSync(bin("drizzle-kit"), ["push", "--force"], { cwd: apiDir, env: api, stdio: ["ignore", "ignore", "inherit"] });
  run(["--import", "tsx", resolve(root, "scripts/verify/seed.mjs"), dbUrl], root);

  const server = serve("api", ["--import", "tsx", "src/index.ts"], apiDir, api);
  await ready("api", server, `http://127.0.0.1:${innerPort}/health/ready`);
  await ready("edge", serve("edge", [edge, "api", o["api-port"], innerPort], root, base), `${apiUrl}/health`);
  run(["--import", "tsx", "src/db/seed-solutions.ts"], apiDir, { ...api, LOG_LEVEL: "warn" }, openSync(resolve(state, "seed.log"), "w"));
  run(["--import", "tsx", resolve(root, "scripts/verify/seed.mjs"), dbUrl, "bundles"], root);

  if (!o["no-web"]) {
    const webDir = resolve(root, "apps/web");
    const out = resolve(state, "web-dist");
    const astro = resolve(webDir, "node_modules/astro/astro.js");
    const env = { ...base, STRALE_API_BASE: apiUrl, STRALE_OPS_INTERVAL_MS: "0" };
    for (const cache of [out, resolve(webDir, ".astro"), resolve(webDir, "node_modules/.astro")]) rmSync(cache, { recursive: true, force: true });
    run(["scripts/prepare-assets.mjs"], webDir, env);
    run([astro, "build", "--outDir", out, "--silent"], webDir, env);
    const site = serve("web", [edge, "web", o["web-port"], out], root, base);
    await ready("web", site, webUrl);
  }
} catch (err) {
  console.error(err.message);
  await stop();
  process.exit(1);
}

console.log(`\nStrale is up after ${Math.round((Date.now() - started) / 1000)} s
  API      ${apiUrl}
  Website  ${o["no-web"] ? "(not started)" : webUrl}
  Database ${dbUrl}
  Logs     ${state}/api.log, edge.log, web.log, seed.log
  Variables the API was given (names only): ${Object.keys(api).join(", ")}
  Stop     node scripts/verify/up.mjs --stop${o.state === "/tmp/strale-verify" ? "" : ` --state ${state}`}`);
