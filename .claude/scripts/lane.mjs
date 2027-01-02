#!/usr/bin/env node
// SYNCED FROM wow-core — edit there.
// Lanes: run several coding agents on one repository without them colliding. One lane is one branch in its own
// worktree with its own .env, port and database. Guide: wow-core templates/lanes/GUIDE.md. Project settings: .claude/lane.json.
//
//   lane.mjs start <name>[:file,glob…] …  create one or more lanes (--needs a,b  --goal "…"  --force past the limit)
//   lane.mjs list                         this repository's lanes
//   lane.mjs check [lane]                 what clashes with main, other lanes and open pull requests (changes nothing)
//   lane.mjs update [lane]                merge main in, resolving listed append-only and generated files
//   lane.mjs ready [lane]                 update, push, verify, check
//   lane.mjs order [lane|#pr …]           a merge order, from trial merges (changes nothing)
//   lane.mjs run [lane] -- <command>      run a command in the lane with the lane's .env
//   lane.mjs done [lane …|--all]          remove lanes whose work is safe on the remote; refuse the rest
//
// Exit: 0 fine · 1 something needs a person or an agent · 2 could not run, or could not check everything.
// A clash with another lane or pull request is a note, not a failure (exit 0): whichever merges second settles it.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv as parseDotenv } from 'node:util';
import { ghGet } from './gh-api.mjs';

const MAIN = 'origin/main';
const PR_REFS = 'refs/lane-pr';
const LIVE_HOURS = 4; // the same session-marker age prune-worktrees.ps1 uses

export class LaneError extends Error {
  constructor(message, code = 1) { super(message); this.code = code; }
}

function sh(command, args, { cwd, allowFail = false, input, env } = {}) {
  try {
    const stdout = execFileSync(command, args, {
      cwd, input, env, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, maxBuffer: 256 * 1024 * 1024,
    });
    return { code: 0, stdout, stderr: '' };
  } catch (error) {
    const result = { code: error.status ?? 127, stdout: String(error.stdout ?? ''), stderr: String(error.stderr ?? error.message), missing: error.code === 'ENOENT' };
    if (allowFail) return result;
    throw new LaneError(`${command} ${args.slice(0, 4).join(' ')} failed: ${(result.stderr || result.stdout).trim().slice(-600)}`, 2);
  }
}
const git = (cwd, ...args) => sh('git', args, { cwd }).stdout.trim();
const tryGit = (cwd, ...args) => sh('git', args, { cwd, allowFail: true });
const lines = (text) => text.split('\n').filter(Boolean);
const hash = (text) => createHash('sha256').update(text).digest('hex');
const PLAIN = ['-c', 'core.quotePath=false']; // file names as they are, not escaped
const AS_LANE = ['-c', 'user.name=lane', '-c', 'user.email=lane@localhost']; // for trial commits no branch ever points at

// ---------- project settings and lane records ----------

export function context(cwd = process.cwd()) {
  const top = tryGit(cwd, 'rev-parse', '--show-toplevel');
  if (top.code) throw new LaneError('Not inside a git repository.', 2);
  const common = path.resolve(cwd, git(cwd, 'rev-parse', '--git-common-dir'));
  const root = path.resolve(lines(git(cwd, 'worktree', 'list', '--porcelain'))[0].slice('worktree '.length));
  const file = path.join(top.stdout.trim(), '.claude', 'lane.json');
  let config = {};
  if (fs.existsSync(file)) {
    try { config = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { throw new LaneError(`${file} is not valid JSON: ${error.message}`, 2); }
  }
  return { here: path.resolve(top.stdout.trim()), root, dir: path.join(common, 'lanes'), config };
}

export function readLanes(ctx) {
  if (!fs.existsSync(ctx.dir)) return [];
  return fs.readdirSync(ctx.dir).filter((f) => f.endsWith('.json')).sort()
    .map((f) => path.join(ctx.dir, f)).map((file) => {
      try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new LaneError(`${file} cannot be read. Its lane's folder and branch are untouched; delete that one file to go on.`, 2); }
    });
}
function writeWhole(file, value) { // a cut-off write must not leave half a file
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}
const saveLane = (ctx, lane) => writeWhole(path.join(ctx.dir, `${lane.name}.json`), lane);
function findLane(ctx, name) {
  const lanes = readLanes(ctx);
  const lane = name ? lanes.find((l) => l.name === name) : lanes.find((l) => path.resolve(l.path) === ctx.here);
  if (lane) return lane;
  if (name) throw new LaneError(`No lane called "${name}". Run: lane.mjs list`);
  // A cloud session is its own container: its checkout is the lane, without a record.
  return { name: 'this checkout', branch: git(ctx.here, 'rev-parse', '--abbrev-ref', 'HEAD'), path: ctx.here, files: [], needs: [] };
}

// Ports and memory belong to the machine, so lanes of every repository count. This folder lists where their records are.
const machineDir = () => process.env.LANE_HOME ?? path.join(os.homedir(), '.wow-lanes');
function machineLanes(ctx) {
  const file = path.join(machineDir(), 'repositories.json');
  let dirs = [];
  try { dirs = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet, or damaged: every repository adds itself again at its next start */ }
  return { file, dirs, lanes: [...new Set([ctx.dir, ...dirs])].flatMap((dir) => readLanes({ dir })).filter((l) => fs.existsSync(l.path)) };
}

/**
 * One lane command at a time per folder, so two starts cannot pick the same port or name. The lock is a local network
 * port: the system lets exactly one program hold it and frees it when that program ends, however it ends.
 */
async function withLock(dir, action) {
  fs.mkdirSync(dir, { recursive: true });
  const port = 20_000 + parseInt(hash(path.resolve(dir)).slice(0, 8), 16) % 10_000;
  let server = null;
  for (let waited = 0; !server; waited += 25) {
    server = await listen(port);
    if (server) break;
    if (waited === 2000) console.error('Waiting for another lane command to finish.');
    if (waited > 90_000) throw new LaneError(`Local port ${port}, which lane commands use to take turns, stayed taken for 90 seconds: another lane command is still running, or another program uses it.`, 2);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  try { return await action(); } finally { await new Promise((resolve) => server.close(resolve)); }
}
const listen = (port) => new Promise((resolve, reject) => {
  const server = net.createServer((socket) => socket.destroy());
  server.once('error', (error) => (['EADDRINUSE', 'EACCES'].includes(error.code) ? resolve(null) : reject(error))).listen({ port, host: '127.0.0.1', exclusive: true }, () => resolve(server));
});

// ---------- files, globs and merges ----------

export function globToRegExp(glob) {
  const body = glob.replace(/\\/g, '/').replace(/[.+^${}()|[\]]/g, '\\$&')
    .replace(/\*\*\/|\*\*|\*|\?/g, (m) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[m]);
  return new RegExp(`^${body}${glob.endsWith('/') ? '.*' : ''}$`);
}
export const matches = (file, globs = []) => globs.some((g) => globToRegExp(g).test(file));

const mergeBase = (cwd, a, b) => tryGit(cwd, 'merge-base', a, b).stdout.trim() || null;
const changed = (cwd, from, to) => lines(git(cwd, ...PLAIN, 'diff', '--name-only', '--no-renames', from, to));

/** Trial merge without touching any checkout: the resulting tree, and the versions of each file that conflicts. */
export function trialMerge(cwd, ours, theirs) {
  const result = tryGit(cwd, ...PLAIN, 'merge-tree', '--write-tree', '--no-messages', ours, theirs);
  if (result.code > 1) throw new LaneError(`Trial merge failed: ${result.stderr.trim().slice(-300)}`, 2);
  const [tree, ...rest] = lines(result.stdout);
  const versions = versionsOf(rest);
  // A folder split in two can conflict without git naming a file.
  return { tree, versions, conflicts: result.code ? (versions.size ? [...versions.keys()] : ['a renamed folder']) : [] };
}
/** Git's "mode blob stage<tab>file" lines, by file. */
function versionsOf(rows) {
  const files = new Map();
  for (const row of rows) { const [info, file] = row.split('\t'); files.set(file, [...(files.get(file) ?? []), info.split(' ')]); }
  return files;
}

/**
 * Both sides only added lines: keep main's, then ours. Null when a side changed or removed an existing line, or when
 * both added the same line or the same JSON key: that is one thing said twice, and only a person can pick.
 */
export function keepBoth(diff3) {
  const out = []; const added = { ours: new Set(), theirs: new Set() };
  const what = (line) => line.match(/^\s*("[^"]+")\s*:/)?.[1] ?? line.trim();
  let part = null; let ours = []; let theirs = [];
  for (const line of diff3.split('\n')) {
    if (part === null && line.startsWith('<<<<<<< ')) { part = 'ours'; ours = []; theirs = []; }
    else if (part === 'ours' && line.startsWith('||||||| ')) part = 'base';
    else if (part === 'base' && line === '=======') part = 'theirs';
    else if (part === 'theirs' && line.startsWith('>>>>>>> ')) {
      out.push(...theirs, ...ours); part = null;
      for (const l of theirs) added.theirs.add(what(l));
      for (const l of ours) added.ours.add(what(l));
    }
    else if (part === 'ours') ours.push(line);
    else if (part === 'theirs') theirs.push(line);
    else if (part === 'base') { if (line.trim()) return null; }
    else out.push(line);
  }
  if (part !== null || [...added.ours].some((l) => /[\p{L}\d]/u.test(l) && added.theirs.has(l))) return null;
  return out.join('\n');
}

/** A conflicted file with both additions kept, or null when a person has to look. Takes git's three versions of it. */
function keepBothIn(cwd, file, versions) {
  // Added or deleted on one side, or a link: not a list both sides added to.
  if (versions.length !== 3 || versions.some(([mode]) => !mode.startsWith('100'))) return null;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-'));
  try {
    for (const [, blob, stage] of versions) {
      const bytes = execFileSync('git', ['cat-file', 'blob', blob], { cwd, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
      if (!Buffer.from(bytes.toString('utf8')).equals(bytes)) return null; // not UTF-8 text
      fs.writeFileSync(path.join(temp, stage), bytes);
    }
    const merged = sh('git', ['merge-file', '-p', '--diff3', '2', '1', '3'], { cwd: temp, allowFail: true });
    if (merged.code >= 127) return null; // an error, not a number of conflicts
    const kept = keepBoth(merged.stdout);
    if (kept !== null && file.endsWith('.json')) { try { JSON.parse(kept); } catch { return null; } } // two kept lines can lack a comma
    return kept;
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

/** The conflicts of a trial merge that "update" would leave to a person. */
const needsPerson = (ctx, trial) => trial.conflicts.filter((file) => {
  const versions = trial.versions.get(file) ?? [];
  if (generatedFor(ctx.config, file)) return !['2', '3'].every((side) => versions.some(([, , stage]) => stage === side));
  return !matches(file, ctx.config.append) || keepBothIn(ctx.root, file, versions) === null;
});

/** The lane as it stands, unsaved files included, as a commit that no branch points at. Touches no checkout or index. */
function snapshot(cwd) {
  const head = git(cwd, 'rev-parse', 'HEAD');
  if (!dirty(cwd)) return head;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-'));
  try {
    const index = path.join(temp, 'index'); const env = { ...process.env, GIT_INDEX_FILE: index };
    const real = path.resolve(cwd, git(cwd, 'rev-parse', '--git-path', 'index'));
    fs.copyFileSync(real, index);
    fs.utimesSync(index, fs.statSync(real).atime, fs.statSync(real).mtime); // git trusts files older than its index: a newer copy hides fresh edits
    sh('git', ['add', '-A'], { cwd, env });
    return git(cwd, ...AS_LANE, 'commit-tree', sh('git', ['write-tree'], { cwd, env }).stdout.trim(), '-p', head, '-m', 'unsaved work');
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
const isMerged = (cwd, ref) => { try { return inMain(cwd, ref); } catch { return false; } }; // unknown counts as not merged
/** Its content is on main, also after a squash merge: merging it again would change nothing. */
function inMain(cwd, ref) {
  if (!tryGit(cwd, 'merge-base', '--is-ancestor', ref, MAIN).code) return true;
  const again = trialMerge(cwd, MAIN, ref);
  return !again.conflicts.length && again.tree === git(cwd, 'rev-parse', `${MAIN}^{tree}`);
}

const generatedFor = (config, file) => (config.generated ?? []).find((g) => matches(file, g.files));
/** Whether a lane may plan to change it next to another lane. What a real conflict needs is up to byHand. */
const shareable = (config, file) => matches(file, config.append) || Boolean(generatedFor(config, file));

// ---------- pull requests ----------

const claimLine = (body, label) => {
  const found = String(body ?? '').match(new RegExp(`^\\W*Lane ${label}:\\W*(.+)$`, 'im'));
  return found ? found[1].split(',').map((s) => s.replace(/[`*]{1,2}$|^`/g, '').trim()).filter((s) => s && !/^none$/i.test(s)) : [];
};
export const claimText = (lane) => `Lane files: ${lane.files.join(', ') || 'none'}\nLane needs: ${lane.needs.join(', ') || 'none'}`;

/** Open pull requests with their heads fetched, or a reason they could not be read. */
async function openPullRequests(ctx) {
  const origin = git(ctx.root, 'config', '--get', 'remote.origin.url');
  const slug = /^(https?:\/\/|ssh:\/\/|git@)/.test(origin) && origin.replace(/\.git$/, '').match(/([^/:]+)\/([^/]+)$/);
  if (!slug) return { prs: [], reason: 'origin is not a GitHub address' };
  const all = [];
  try {
    for (let page = 1; ; page += 1) {
      const batch = await ghGet(`repos/${slug[1]}/${slug[2]}/pulls?state=open&per_page=100&page=${page}`, { maxWaitMs: 5000 });
      all.push(...batch);
      if (batch.length < 100) break;
    }
  } catch (error) { return { prs: [], reason: error.message.split('. ')[0].slice(0, 160) }; }
  const prs = all.map((p) => ({ name: `#${p.number}`, number: p.number, title: p.title, branch: p.head.ref, sha: p.head.sha, files: claimLine(p.body, 'files'), needs: claimLine(p.body, 'needs') }));
  if (prs.length) {
    const fetched = tryGit(ctx.root, 'fetch', '--quiet', '--no-tags', 'origin', ...prs.map((p) => `+refs/pull/${p.number}/head:${PR_REFS}/${p.number}`));
    if (fetched.code) return { prs: [], reason: `could not fetch pull requests: ${lines(fetched.stderr).at(-1)}` };
  }
  return { prs: prs.map((p) => ({ ...p, head: `${PR_REFS}/${p.number}` })), reason: null };
}

/** Cloud checkouts are shallow; comparing needs the commit where the branches split. */
function fetchMain(ctx) {
  const got = tryGit(ctx.root, 'fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main');
  if (got.code) throw new LaneError(`Could not fetch main: ${got.stderr.trim().slice(-300)}`, 2);
}
function deepen(ctx, heads) {
  if (git(ctx.root, 'rev-parse', '--is-shallow-repository') !== 'true') return;
  if (heads.every((h) => mergeBase(ctx.root, MAIN, h))) return;
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
  tryGit(ctx.root, 'fetch', '--quiet', '--no-tags', '--filter=blob:none', `--shallow-since=${since}`, 'origin', '+refs/heads/main:refs/remotes/origin/main',
    ...heads.filter((h) => h.startsWith(PR_REFS)).map((h) => `+refs/pull/${h.split('/').at(-1)}/head:${h}`));
}

// ---------- start ----------

function parseStart(args) {
  const lanes = []; const options = { needs: [], goal: '', force: false };
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--needs') options.needs = (args[++i] ?? '').split(',').filter(Boolean);
    else if (args[i] === '--goal') options.goal = args[++i] ?? '';
    else if (args[i] === '--force') options.force = true;
    else if (args[i].startsWith('-')) throw new LaneError(`Unknown option ${args[i]}.`, 2);
    else {
      const [name, ...rest] = args[i].split(':');
      if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) throw new LaneError(`"${name}": use lower-case letters, digits and hyphens, at most 40.`, 2);
      lanes.push({ name, files: rest.join(':').split(',').filter(Boolean) });
    }
  }
  if (!lanes.length) throw new LaneError('Name at least one lane: lane.mjs start fix-login export-csv', 2);
  return { lanes, options };
}

/** Lanes this machine carries. Memory decides: one compile takes about 2.2 GB (templates/lanes/GUIDE.md "How many"). */
export function laneLimit(cores = os.availableParallelism(), memoryGb = os.totalmem() / 2 ** 30) {
  return Math.max(1, Math.min(cores * 2, Math.floor((memoryGb - 2) / 2.5)));
}

/** Full checks at once on this machine, all repositories together: one can fill several compilers, about 5 GB. */
export function checkLimit(memoryGb = os.totalmem() / 2 ** 30) {
  return Math.max(1, Math.floor((memoryGb - 2) / 6));
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

/** Wait for a turn, run, give the turn back. A turn held by a program that has died is free again. */
export async function takeTurn(label, action, { dir = path.join(os.tmpdir(), 'lane-checks'), limit = checkLimit(), print = () => {}, pause = 2000 } = {}) {
  let mine = null; let told = false;
  while (!mine) {
    const holders = await withLock(dir, () => {
      const held = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => path.join(dir, f)).flatMap((file) => {
        try { return [{ file, ...JSON.parse(fs.readFileSync(file, 'utf8')) }]; } catch (error) { if (error.code === 'ENOENT') return []; throw error; } // just given back
      });
      for (const h of held.filter((x) => !alive(x.pid))) fs.rmSync(h.file, { force: true });
      const live = held.filter((x) => alive(x.pid));
      if (live.length < limit) { mine = path.join(dir, `${process.pid}-${Date.now()}.json`); fs.writeFileSync(mine, JSON.stringify({ pid: process.pid, label })); }
      return live;
    });
    if (!mine) {
      if (!told) { print(`${label}: pushed and safe; waiting for a turn (${holders.map((h) => h.label).join(', ')} checking now).`); told = true; }
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
  try { return await action(); } finally { fs.rmSync(mine, { force: true }); }
}

async function pickPort(taken) {
  for (let port = 4100; port < 4900; port += 10) {
    const free = !taken.includes(port) && await listen(port);
    if (free) { await new Promise((resolve) => free.close(resolve)); return port; }
  }
  throw new LaneError('No free port between 4100 and 4900.', 2);
}

// ---------- .env and database ----------

const DATABASE = /^(jdbc:|[\w-]+\+)?(postgres(ql)?|mysql2?|mariadb|mongodb|rediss?|valkeys?|pgsql|psql|postgis|mssql|sqlserver|cockroachdb|libsql|clickhouse)(\+[\w-]+|:[\w:-]+)?:\/\//i;
const DATABASE_WORDS = /(?:^|[\s;])(host|hostaddr|service|server|data source|dbname|database|initial catalog)\s*=\s*'?([^\s';]*)/gi; // host=… dbname=…
const DATABASE_KEY = /(^|_)(PG|POSTGRES|POSTGRESQL|DB|DATABASE|MYSQL|MONGO|MONGODB|REDIS)(_|$)/i;
const DATABASE_HOST = /(^|_)(PG|POSTGRES|POSTGRESQL|DB|DATABASE|MYSQL|MONGO|MONGODB|REDIS)_?(HOST(ADDR|NAME)?|SERVER|SERVICE)$/i;
const isLocal = (host) => ['', 'localhost', '127.0.0.1', '::1', '[::1]'].includes(host) || host.startsWith('/');

/** Null when the value is not a database address. An address that cannot be read counts as not local. */
function databaseUrl(text) {
  const value = text.trim();
  if (!DATABASE.test(value)) {
    const words = [...value.matchAll(DATABASE_WORDS)].map(([, key, word]) => [key.toLowerCase(), word]);
    const name = words.find(([key]) => /^(dbname|database|initial catalog)$/.test(key))?.[1] ?? null;
    const hosts = words.filter(([key]) => /^(host|hostaddr|service|server|data source)$/.test(key));
    return hosts.length && (name || hosts.some(([key]) => key === 'service')) ? { name, local: hosts.every(([key, host]) => key !== 'service' && isLocal(host)) } : null;
  }
  try {
    const [scheme] = value.match(/^.*?:\/\//); // jdbc:mysql:aws:// is not a scheme a URL can hold
    const url = new URL(`db://${value.slice(scheme.length)}`);
    const hosts = [url.hostname, ...[...url.searchParams].filter(([key]) => /host|service/i.test(key)).map(([, host]) => host)];
    return { url, scheme, name: decodeURIComponent(url.pathname.slice(1)), local: hosts.every(isLocal) };
  } catch { return { name: null, local: false }; }
}
function elsewhere(key, value) {
  const known = databaseUrl(value);
  if (known) return !known.local;
  // Under a database's name, an address of a kind not listed above counts too.
  if (DATABASE_KEY.test(key) && /^\s*[a-z][\w+.:-]*:\/\//i.test(value)) { try { return !isLocal(new URL(value.trim()).hostname); } catch { return true; } }
  return DATABASE_HOST.test(key) && !isLocal(value.trim());
}

export const parseEnv = (text) => ({ ...parseDotenv(text.replace(/\r\n/g, '\n')) });

/** The lane's .env: own ports, own database, and no address of a database that is not on this machine. */
export function laneEnv(text, { ports = {}, database = null }) {
  const dropped = []; const seen = new Set(); const moved = [];
  const parsed = text.split(/\r?\n/).map((line) => {
    const key = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/)?.[1];
    return { line, key, value: key ? parseEnv(line)[key] ?? '' : '' };
  });
  for (const { key, value } of parsed) if (key in ports && value) moved.push([value, ports[key]]);
  const out = parsed.map(({ line, key, value }) => {
    if (!key) return line;
    if (key in ports) { seen.add(key); return `${key}=${ports[key]}`; }
    if (elsewhere(key, value)) { dropped.push(key); return `# ${key} left out: it points at a database on another machine`; }
    const db = databaseUrl(value);
    if (db?.url && database && db.name === database.from) { db.url.pathname = `/${database.to}`; return `${key}="${db.scheme}${db.url.href.slice(5)}"`; }
    return moved.reduce((l, [from, to]) => l.replace(new RegExp(`((?:localhost|127\\.0\\.0\\.1):)${from}(?!\\d)`, 'g'), `$1${to}`), line);
  });
  for (const key of Object.keys(ports)) if (!seen.has(key)) out.push(`${key}=${ports[key]}`);
  const made = `${out.join('\n').replace(/\n+$/, '')}\n`;
  // Read the result the way the project will: a spelling the lines above missed stops here instead of reaching a lane.
  for (const [key, value] of Object.entries(parseEnv(made))) {
    if (elsewhere(key, value) || (database && databaseUrl(value)?.name === database.from)) throw new LaneError(`${key} in .env still points outside the lane. Write it on one line as KEY="address".`, 2);
  }
  return { text: made, dropped };
}

/** What a lane's commands run with: the shell's settings, without databases elsewhere, then the lane's own .env. */
function envOf(ctx, lane) {
  const file = path.join(lane.path, '.env'); const { urlKey, adminUrlKey } = ctx.config.database ?? {};
  const inherited = Object.entries(process.env).filter(([key, value]) => !elsewhere(key, value) && !(lane.port && [urlKey, adminUrlKey].includes(key)));
  return { ...Object.fromEntries(inherited), ...(fs.existsSync(file) ? parseEnv(fs.readFileSync(file, 'utf8')) : {}) };
}

function psql(ctx, adminUrl, sql) {
  if (!databaseUrl(adminUrl ?? '')?.local) return { code: 2, stdout: '', stderr: `${ctx.config.database.adminUrlKey ?? ctx.config.database.urlKey} is not an address on this machine, so nothing was sent to it.` };
  const attempts = [['psql', adminUrl], ...(ctx.config.database.psql ? [ctx.config.database.psql] : [])];
  // PGHOSTADDR and PGSERVICE would override the address itself.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG(?!PASS)/i.test(key)));
  let last;
  for (const [command, ...args] of attempts) {
    last = sh(command, [...args, '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-At', '-c', sql], { cwd: ctx.root, env, allowFail: true });
    if (!last.missing) break;
  }
  return last;
}
/** The main checkout's settings: what lanes are copied from, and how its database server is reached. */
function rootEnv(ctx) {
  const { file = '.env', example = '.env.example' } = ctx.config.env ?? {};
  const source = [file, example].map((f) => path.join(ctx.root, f)).find((f) => fs.existsSync(f));
  const text = source ? fs.readFileSync(source, 'utf8') : '';
  const values = parseEnv(text); const { urlKey, adminUrlKey } = ctx.config.database ?? {};
  return { source, text, values, admin: values[adminUrlKey ?? urlKey] };
}

function shell(command, { cwd, env, quiet }) {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd, env, shell: true, windowsHide: true, stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
    let tail = '';
    for (const stream of [child.stdout, child.stderr]) stream?.on('data', (d) => { tail = (tail + d).slice(-4000); });
    child.once('error', (error) => resolve({ code: 127, tail: error.message }));
    // The message itself first: a Node stack trace would push it out of the last lines.
    child.once('close', (code) => resolve({ code: code ?? 1, tail: [...lines(tail).filter((l) => /^\S*error\b/i.test(l.trim())).slice(0, 2), ...lines(tail).slice(-6)].join('\n') }));
  });
}

function quoted(word) {
  if ((process.platform === 'win32' ? /^[\w@+=:.-]+$/ : /^[\w@%+=:,./-]+$/).test(word)) return word; // cmd reads ./tool unquoted as "."
  if (process.platform !== 'win32') return `'${word.replace(/'/g, `'\\''`)}'`;
  return `"${word.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

function installCommand(ctx, cwd) {
  if ('install' in ctx.config) return ctx.config.install;
  if (fs.existsSync(path.join(cwd, 'pnpm-lock.yaml'))) return 'pnpm install --frozen-lockfile --prefer-offline';
  if (fs.existsSync(path.join(cwd, 'package-lock.json'))) return 'npm ci --prefer-offline --no-audit --no-fund';
  return null;
}

async function setUp(ctx, lane) {
  const { env = {}, database } = ctx.config;
  const { source, text, values, admin } = rootEnv(ctx);
  const notes = [];
  let move = null;
  if (database) {
    const from = databaseUrl(values[database.urlKey] ?? '');
    if (!from?.local) notes.push(`no database: ${database.urlKey} is not a local address in ${source ? path.basename(source) : '.env'}`);
    // The short code keeps two repositories, or two long names cut at 63 characters, from meeting in one database.
    else move = { from: from.name, to: `${`${from.name}_lane_${lane.name.replace(/-/g, '_')}`.slice(0, 54)}_${hash(lane.path).slice(0, 8)}` };
  }
  const ports = Object.fromEntries((env.ports ?? ['PORT']).map((key, i) => [key, lane.port + i]));
  if (source || env.ports) {
    const file = path.join(lane.path, '.env');
    if (fs.existsSync(file) && hash(fs.readFileSync(file)) !== lane.env) notes.push('its .env was changed by hand and is left as it is');
    else {
      const made = laneEnv(text, { ports, database: move });
      lane.env = hash(made.text); saveLane(ctx, lane);
      fs.writeFileSync(file, made.text, { mode: 0o600 });
      if (made.dropped.length) notes.push(`left out of .env (database on another machine): ${made.dropped.join(', ')}`);
    }
  }
  const install = installCommand(ctx, lane.path);
  if (install) {
    const ran = await shell(install, { cwd: lane.path, env: envOf(ctx, lane), quiet: true });
    if (ran.code) throw new LaneError(`${lane.name}: "${install}" failed.\n${ran.tail}`, 2);
  }
  if (move) {
    if (lane.database !== move.to) {
      const exists = psql(ctx, admin, `select 1 from pg_database where datname = '${move.to}'`);
      if (exists.code) throw new LaneError(`${lane.name}: the local database did not answer. Start it, then run the same start again.\n${exists.stderr.trim().slice(-300)}`, 2);
      if (exists.stdout.trim()) throw new LaneError(`${lane.name}: a database ${move.to} exists already and this lane did not make it. Remove it if nothing needs it, then run the same start again.`, 2);
      // Copying the main checkout's database takes under a second. It is refused while something is connected to
      // that database, or when it does not exist yet; then start empty and let the migrations fill it.
      const copied = psql(ctx, admin, `create database "${move.to}" template "${move.from}"`);
      if (copied.code) {
        const empty = psql(ctx, admin, `create database "${move.to}"`);
        if (empty.code) throw new LaneError(`${lane.name}: could not create ${move.to}: ${empty.stderr.trim().slice(-300)}`, 2);
        notes.push(`its database starts EMPTY, because ${move.from} could not be copied: ${lines(copied.stderr)[0]?.slice(0, 200)}`);
      }
      lane.database = move.to; saveLane(ctx, lane); // written only for a database this lane made: "done" drops it
    }
    if (database.migrate) {
      const ran = await shell(database.migrate, { cwd: lane.path, env: envOf(ctx, lane), quiet: true });
      if (ran.code) throw new LaneError(`${lane.name}: "${database.migrate}" failed.\n${ran.tail}`, 2);
    }
  }
  lane.ready = true; saveLane(ctx, lane);
  return notes;
}

/** Files both claims cover: existing ones, and named ones that do not exist yet. */
export function claimOverlap(a, b, tracked) {
  const named = [...a, ...b].filter((f) => !/[*?]|\/$/.test(f));
  return [...new Set([...named, ...tracked])].filter((f) => matches(f, a) && matches(f, b));
}

async function start(ctx, args, print) {
  const { lanes: wanted, options } = parseStart(args);
  fetchMain(ctx);
  const created = await withLock(machineDir(), async () => {
    const existing = readLanes(ctx); const machine = machineLanes(ctx);
    const fresh = wanted.filter((w) => !existing.some((l) => l.name === w.name));
    const done = wanted.filter((w) => existing.some((l) => l.name === w.name && l.ready));
    if (done.length) throw new LaneError(`Already started: ${done.map((l) => l.name).join(', ')}.`);
    const unknown = options.needs.filter((need) => !/^#\d+$/.test(need) && ![...existing, ...wanted].some((l) => l.name === need));
    if (unknown.length) throw new LaneError(`--needs ${unknown.join(', ')}: no such lane. Name a lane, or a pull request as '#12'.`);
    const limit = ctx.config.maxLanes ?? laneLimit();
    if (machine.lanes.length + fresh.length > limit && !options.force) {
      throw new LaneError(`${machine.lanes.length} lane(s) on this machine already, all repositories together, and it carries ${limit}. Close some (lane.mjs done --all), start fewer, or add --force.`);
    }
    if (!machine.dirs.includes(ctx.dir)) writeWhole(machine.file, [...machine.dirs.filter((d) => fs.existsSync(d)), ctx.dir]);
    const worktrees = lines(git(ctx.root, 'worktree', 'list', '--porcelain')).filter((l) => l.startsWith('worktree ')).map((l) => path.resolve(l.slice(9)));
    const taken = machine.lanes.map((l) => l.port);
    for (const want of wanted) {
      let lane = existing.find((l) => l.name === want.name);
      const folder = lane?.path ?? path.join(path.dirname(ctx.root), `${path.basename(ctx.root)}--wt-${want.name}`);
      const listed = worktrees.includes(path.resolve(folder)); const there = fs.existsSync(folder);
      if (lane?.folder && listed && there) continue; // an earlier start got this far
      if (lane && there) throw new LaneError(`${folder} is incomplete: the first start was cut off while making it. Run: git worktree remove -f -f ${folder}   Then start again.`);
      if (there) throw new LaneError(`${folder} exists already and is not a lane. Move it away or use another name.`);
      if (listed) throw new LaneError(`${folder} is gone but git still lists it. If it was moved: git worktree repair <new folder>. If it was deleted: git worktree prune. Then start again.`);
      if (!lane) {
        const port = await pickPort(taken); taken.push(port);
        lane = { name: want.name, branch: `${ctx.config.branchPrefix ?? 'lane/'}${want.name}`, path: folder, port, files: want.files, needs: options.needs.filter((need) => need !== want.name), goal: options.goal, started: new Date().toISOString(), ready: false };
      }
      // A name used before: carry on with its unmerged work, or start over when nothing of it is left to merge.
      const old = !tryGit(ctx.root, 'rev-parse', '--verify', '--quiet', `refs/heads/${lane.branch}`).code;
      const resume = old && tryGit(ctx.root, 'merge-base', '--is-ancestor', lane.branch, MAIN).code !== 0;
      if (resume && isMerged(ctx.root, lane.branch)) throw new LaneError(`${lane.branch} was merged already. Use a new name for new work.`);
      lane.resumed = resume; lane.from = git(ctx.root, 'rev-parse', resume ? lane.branch : MAIN);
      saveLane(ctx, lane); // before the folder, so a start that is cut off can be run again
      const added = tryGit(ctx.root, '-c', 'checkout.workers=0', 'worktree', 'add', '--quiet', ...(resume ? [lane.path, lane.branch] : ['--no-track', '-B', lane.branch, lane.path, MAIN]));
      if (added.code) { fs.unlinkSync(path.join(ctx.dir, `${lane.name}.json`)); throw new LaneError(`${lane.name}: no folder was made: ${added.stderr.trim().slice(-300)}`, 2); }
      lane.folder = true; saveLane(ctx, lane);
      if (resume) print(`${lane.name}  continues the unmerged work on ${lane.branch}`);
    }
    return readLanes(ctx).filter((l) => wanted.some((w) => w.name === l.name));
  });

  const tracked = lines(git(ctx.root, ...PLAIN, 'ls-tree', '-r', '--name-only', MAIN));
  const others = readLanes(ctx);
  const queue = [...created]; const failed = [];
  await Promise.all(Array.from({ length: Math.max(1, Math.floor(os.availableParallelism() / 2)) }, async () => {
    for (let lane = queue.shift(); lane; lane = queue.shift()) {
      const began = Date.now();
      try {
        const notes = await setUp(ctx, lane);
        print(`${lane.name}  ready in ${((Date.now() - began) / 1000).toFixed(0)} s\n  folder    ${lane.path}\n  branch    ${lane.branch}${lane.env ? `\n  port      ${lane.port}` : ''}${lane.database ? `\n  database  ${lane.database}` : ''}`);
        for (const note of notes) print(`  note      ${note}`);
      } catch (error) { failed.push(lane.name); print(`${lane.name}  NOT READY: ${error.message}`); }
    }
  }));
  // Once per pair, at the end, and only for files a person must divide: listed list files merge by themselves.
  const claims = others.map((o) => ({ ...o, files: o.files.filter((f) => !shareable(ctx.config, f)) }));
  claims.forEach((a, i) => claims.slice(i + 1).forEach((b) => {
    if (![a, b].some((l) => created.some((c) => c.name === l.name)) || a.needs.includes(b.name) || b.needs.includes(a.name)) return;
    const both = claimOverlap(a.files, b.files, tracked).filter((f) => !shareable(ctx.config, f));
    if (both.length) print(`Clash: ${a.name} and ${b.name} both plan to change ${both[0]}${both.length > 1 ? ` (${both.length} files)` : ''}. Give one lane those files, or start one after the other.`);
  }));
  if (failed.length) throw new LaneError(`Not ready: ${failed.join(', ')}. Fix the cause and run the same start again; finished steps are kept.`, 2);
}

// ---------- list, check ----------

const unsavedFiles = (cwd) => lines(sh('git', ['--no-optional-locks', ...PLAIN, 'status', '--porcelain', '--untracked-files=all'], { cwd }).stdout).map((l) => l.slice(3));
const dirty = (cwd) => unsavedFiles(cwd).length;
const nameUnsaved = (cwd) => { const files = unsavedFiles(cwd); return `${files.length} unsaved file(s): ${files.slice(0, 3).join(', ')}${files.length > 3 ? '…' : ''}`; };

function list(ctx, print) {
  const lanes = readLanes(ctx);
  if (!lanes.length) return print('No lanes in this repository.');
  for (const lane of lanes) {
    if (!fs.existsSync(lane.path)) { print(`${lane.name}  folder is gone; "lane.mjs done ${lane.name}" clears the record`); continue; }
    const [behind, ahead] = git(lane.path, 'rev-list', '--left-right', '--count', `${MAIN}...HEAD`).split(/\s+/);
    print(`${lane.name}${lane.ready ? '' : '  (setup not finished)'}  port ${lane.port}  ${ahead} commit(s), ${dirty(lane.path)} unsaved file(s), ${behind} behind main${lane.needs.length ? `, needs ${lane.needs.join(', ')}` : ''}${lane.goal ? `  ${lane.goal}` : ''}`);
  }
  return print(`${machineLanes(ctx).lanes.length} of ${ctx.config.maxLanes ?? laneLimit()} lanes in use on this machine.`);
}

async function check(ctx, name, print) {
  const lane = findLane(ctx, name);
  fetchMain(ctx);
  const { prs, reason } = await openPullRequests(ctx);
  const others = readLanes(ctx).filter((l) => l.branch !== lane.branch && fs.existsSync(l.path));
  const rivals = [...others.map((l) => ({ ...l, head: snapshot(l.path) })),
    ...prs.filter((p) => p.branch !== lane.branch && !others.some((o) => o.branch === p.branch))];
  const head = snapshot(lane.path); // unsaved work counts too: that is where a clash is still cheap
  deepen(ctx, [head, ...rivals.map((r) => r.head)]);
  const base = mergeBase(lane.path, MAIN, head);
  if (!base) throw new LaneError('Cannot find where this branch left main (the checkout is too shallow), so nothing was compared.', 2);

  const mine = new Set(changed(lane.path, base, head));
  const outside = lane.files.length ? [...mine].filter((f) => !matches(f, lane.files)) : [];
  const main = trialMerge(lane.path, head, MAIN); const { conflicts } = main;
  const byHand = needsPerson(ctx, main);
  print(`${lane.name}: ${mine.size} file(s) changed, ${git(lane.path, 'rev-list', '--count', '--first-parent', `HEAD..${MAIN}`)} commit(s) behind main.`);
  if (outside.length) print(`Outside the declared files: ${outside.slice(0, 6).join(', ')}${outside.length > 6 ? ` and ${outside.length - 6} more` : ''}`);
  if (conflicts.length) print(`Conflicts with main: ${byHand.join(', ') || 'none by hand'}${conflicts.length > byHand.length ? ` (${conflicts.length - byHand.length} more that "update" resolves)` : ''}`);
  else print('Merges cleanly with main.');

  let unknown = 0; let clean = 0; let later = 0; const clashes = [];
  for (const rival of rivals) {
    const split = mergeBase(lane.path, MAIN, rival.head);
    if (!split) { unknown += 1; continue; }
    const theirs = changed(lane.path, split, rival.head);
    const planned = rival.files.length ? [...mine].filter((f) => matches(f, rival.files) && !theirs.includes(f)) : [];
    // Always the trial merge itself: a renamed folder clashes with a new file in it, and no name is shared.
    const files = needsPerson(ctx, trialMerge(lane.path, head, rival.head));
    // A file that already conflicts with main conflicts with everything built on a newer main: that says nothing about them.
    // The other way round, a file this lane never touched can be the other one's own conflict with main.
    const theirOwn = files.some((f) => !mine.has(f)) ? trialMerge(lane.path, MAIN, rival.head).conflicts : [];
    const own = files.filter((f) => !conflicts.includes(f) && (mine.has(f) || !theirOwn.includes(f)));
    if (own.length) clashes.push({ rival, files: own, word: 'conflicts in' });
    else if (planned.length) clashes.push({ rival, files: planned, word: 'plans to change' });
    else if (files.some((f) => conflicts.includes(f))) later += 1;
    else if (theirs.some((f) => mine.has(f))) clean += 1;
  }
  for (const { rival, files, word } of clashes.sort((a, b) => b.files.length - a.files.length).slice(0, 10)) {
    print(`${rival.name} ${word} ${files.slice(0, 4).join(', ')}${files.length > 4 ? ` and ${files.length - 4} more` : ''}${rival.title ? `  (${rival.title.slice(0, 60)})` : ''}`);
  }
  if (clashes.length > 10) print(`…and ${clashes.length - 10} more.`);
  print(`Compared with ${others.length} lane(s) and ${rivals.length - others.length} open pull request(s): ${clashes.length} clash, ${clean} share files but merge cleanly.`);
  if (clashes.length) print('Whichever merges second runs "update" and settles these files. To avoid it, agree that one lane makes the change.');
  if (later) print(`${later} more change the files that conflict with main. Settle those with "update", then check again.`);
  if (unknown) print(`${unknown} could not be compared (history too short).`);
  if (reason) print(`Open pull requests were NOT checked: ${reason}.`);
  if (lane.files.length || lane.needs.length) print(`For the pull request body:\n${claimText(lane)}`);
  if (byHand.length) return 1;
  return reason || unknown ? 2 : 0;
}

// ---------- update, ready ----------

/** Git overwrites ignored files without asking when main adds or changes the same path. */
function ignoredInTheWay(cwd, base) {
  const tracked = new Set(lines(git(cwd, ...PLAIN, 'ls-files'))); const paths = new Set();
  for (const file of lines(git(cwd, ...PLAIN, 'diff', '--name-only', '--no-renames', '--diff-filter=d', base, MAIN))) {
    if (tracked.has(file)) continue;
    if (fs.existsSync(path.join(cwd, file))) paths.add(file);
    for (let up = path.posix.dirname(file); up !== '.'; up = path.posix.dirname(up)) {
      if (!tracked.has(up) && fs.statSync(path.join(cwd, up), { throwIfNoEntry: false })?.isFile()) paths.add(up);
    }
  }
  const all = [...paths]; const found = [];
  while (all.length) found.push(...lines(git(cwd, '--literal-pathspecs', ...PLAIN, 'ls-files', '--others', '--', ...all.splice(0, 100)))); // Windows limits a command's length
  return found.filter((f) => !REBUILT.test(f));
}

async function update(ctx, name, print) {
  const lane = findLane(ctx, name); const cwd = lane.path;
  if (tryGit(cwd, 'rev-parse', '--verify', '--quiet', 'MERGE_HEAD').code === 0) {
    const open = lines(git(cwd, ...PLAIN, 'diff', '--name-only', '--diff-filter=U'));
    throw new LaneError(`${lane.name}: a merge is already in progress. ${open.length ? `Resolve ${open.join(', ')}, git add them, then` : 'Finish it with'} git commit --no-edit.`);
  }
  if (dirty(cwd)) throw new LaneError(`${lane.name}: ${nameUnsaved(cwd)}. Commit or move them first, so a merge can never overwrite them.`);
  fetchMain(ctx); deepen(ctx, [git(cwd, 'rev-parse', 'HEAD')]);
  const base = mergeBase(cwd, MAIN, 'HEAD');
  if (!base) throw new LaneError('Cannot find where this branch left main (the checkout is too shallow).', 2);
  if (base === git(cwd, 'rev-parse', MAIN)) { print(`${lane.name}: already up to date with main.`); return 0; }
  const both = changed(cwd, base, 'HEAD'); const theirs = new Set(changed(cwd, base, MAIN));

  const lost = ignoredInTheWay(cwd, base);
  if (lost.length) throw new LaneError(`${lane.name}: main now has ${lost.slice(0, 3).join(', ')}, and this folder has its own ignored copy that the merge would overwrite. Move it away first.`);

  const merged = tryGit(cwd, 'merge', '--no-commit', '--no-ff', MAIN);
  const conflicted = () => lines(git(cwd, ...PLAIN, 'diff', '--name-only', '--diff-filter=U'));
  if (merged.code && !conflicted().length) throw new LaneError(`${lane.name}: merging main failed: ${(merged.stderr || merged.stdout).trim().slice(-300)}`, 2);

  const resolved = [];
  for (const file of conflicted().filter((f) => matches(f, ctx.config.append))) {
    const kept = keepBothIn(cwd, file, versionsOf(lines(git(cwd, '--literal-pathspecs', ...PLAIN, 'ls-files', '-u', '--', file))).get(file));
    if (kept === null) continue;
    fs.writeFileSync(path.join(cwd, file), kept); git(cwd, 'add', '--', file); resolved.push(file);
  }

  const rebuilds = (f) => !tryGit(cwd, 'cat-file', '-e', `${MAIN}:${f}`).code && generatedFor(ctx.config, f); // not one that main deleted
  const groups = new Set([...both.filter((f) => theirs.has(f)), ...conflicted()].map(rebuilds).filter(Boolean));
  const byHand = conflicted().filter((f) => !rebuilds(f));
  if (byHand.length) {
    print(`${lane.name}: resolve by hand: ${byHand.join(', ')}`);
    if (resolved.length) print(`Already resolved (kept both additions): ${resolved.join(', ')}`);
    for (const g of groups) print(`Afterwards: git checkout ${MAIN} -- ${g.files.join(' ')} && ${g.command}`);
    print('Then: git add <files> && git commit --no-edit. Nothing of yours was discarded.');
    return 1;
  }
  // Every one gets main's copy before any command runs, because one can read another. Commands run in the listed order.
  for (const file of conflicted()) { git(cwd, 'checkout', MAIN, '--', file); resolved.push(file); }
  for (const group of (ctx.config.generated ?? []).filter((g) => groups.has(g))) {
    const ran = await shell(group.command, { cwd, env: envOf(ctx, lane), quiet: true });
    if (ran.code) throw new LaneError(`${lane.name}: "${group.command}" failed during the merge. The merge is still open; fix the cause, run it again, then git commit --no-edit.\n${ran.tail}`);
    git(cwd, 'add', '-A', '--', ...(group.add ?? group.files));
    const gone = both.filter((f) => matches(f, group.add ?? group.files) || (group.add ?? []).some((d) => f.startsWith(`${d}/`))).filter((f) => !fs.existsSync(path.join(cwd, f)));
    if (gone.length) print(`${lane.name}: "${group.command}" renamed or removed ${gone.join(', ')}. Check for tests or notes that still name it.`);
  }
  // A project hook may stop the first commit on purpose (Strale regenerates an index); the second then completes it.
  if (tryGit(cwd, 'commit', '--no-edit', '--quiet').code) git(cwd, 'commit', '--no-edit', '--quiet');
  print(`${lane.name}: main is merged in${resolved.length ? `; resolved ${resolved.join(', ')}` : ''}.`);
  return 0;
}

/** Whether the lane made commits of its own. Taking main in, by merge or fast-forward, does not count as work. */
function hasOwnCommits(ctx, lane) {
  const tip = fs.existsSync(lane.path) ? git(lane.path, 'rev-parse', 'HEAD') : `refs/heads/${lane.branch}`;
  const line = (to) => lines(git(ctx.root, 'rev-list', '--first-parent', '--no-merges', `${lane.from}..${to}`));
  const mains = new Set(line(MAIN));
  return line(tip).some((commit) => !mains.has(commit));
}

/** Lanes this one waits for: started without a commit yet, or not merged. A pull request always counts; look at it. */
function waitsFor(ctx, lane) {
  const lanes = readLanes(ctx);
  return lane.needs.filter((need) => {
    if (need.startsWith('#')) return true;
    const other = lanes.find((l) => l.name === need); const branch = `refs/heads/${other?.branch ?? `${ctx.config.branchPrefix ?? 'lane/'}${need}`}`;
    return !tryGit(ctx.root, 'rev-parse', '--verify', '--quiet', branch).code && ((other && !other.resumed && !hasOwnCommits(ctx, other)) || !inMain(ctx.root, branch));
  });
}

async function ready(ctx, name, print) {
  const lane = findLane(ctx, name);
  const updated = await update(ctx, name, print);
  if (updated) return updated;
  const branch = git(lane.path, 'rev-parse', '--abbrev-ref', 'HEAD');
  if (branch === 'main' || branch === 'HEAD') throw new LaneError('This checkout is not on a branch of its own.');
  git(lane.path, 'push', '--quiet', '-u', 'origin', branch); // before the slow part, so the work is safe
  if (ctx.config.verify) {
    const ran = await takeTurn(lane.name, () => {
      print(`${lane.name}: running ${ctx.config.verify}`);
      return shell(ctx.config.verify, { cwd: lane.path, env: envOf(ctx, lane) });
    }, { print });
    if (ran.code) throw new LaneError(`${lane.name}: ${ctx.config.verify} failed (exit ${ran.code}). The work is pushed but not ready.`);
  } else print('No "verify" command in .claude/lane.json, so nothing was tested.');
  if (dirty(lane.path)) throw new LaneError(`${lane.name}: the checks left ${nameUnsaved(lane.path)}. Commit or remove them, then run ready again.`);
  const waiting = waitsFor(ctx, lane);
  if (waiting.length) print(`${lane.name} waits for ${waiting.join(', ')} to merge first.`);
  return (await check(ctx, name, print)) || (ctx.config.verify ? 0 : 2);
}

// ---------- order ----------

async function order(ctx, names, print) {
  fetchMain(ctx);
  const locals = readLanes(ctx).filter((l) => fs.existsSync(l.path)).map((l) => ({ ...l, head: git(l.path, 'rev-parse', 'HEAD') }));
  let all = locals; let open = null;
  if (names.some((n) => n.startsWith('#'))) {
    const { prs, reason } = await openPullRequests(ctx);
    if (reason) throw new LaneError(`Could not read pull requests: ${reason}.`, 2);
    all = [...locals, ...prs]; open = prs;
  }
  const chosen = names.length ? names.map((n) => all.find((l) => l.name === n) ?? (() => { throw new LaneError(`Not found: ${n}`); })()) : locals;
  deepen(ctx, chosen.map((l) => l.head));
  let rest = chosen.filter((l) => {
    if (!mergeBase(ctx.root, MAIN, l.head)) throw new LaneError(`Cannot compare ${l.name}: history too short.`, 2);
    return changed(ctx.root, mergeBase(ctx.root, MAIN, l.head), l.head).length > 0;
  });
  const empty = chosen.filter((l) => !rest.includes(l)).map((l) => l.name);
  if (empty.length) print(`Left out, nothing committed yet: ${empty.join(', ')}.`);
  if (!rest.length) { print('Nothing to order.'); return names.length ? 1 : 0; }
  for (const l of rest.filter((x) => x.port && dirty(x.path))) print(`${l.name} also has ${nameUnsaved(l.path)}; only what is committed is compared.`);
  let trouble = 0;
  for (const l of rest) {
    const waiting = waitsFor(ctx, l).filter((need) => !rest.some((x) => x.name === need || x.branch === need) && !(open && need.startsWith('#') && !open.some((p) => p.name === need)));
    if (waiting.length) { trouble += 1; print(`${l.name} waits for ${waiting.join(', ')}, which is not in this order.`); }
  }
  const hard = (a, b) => needsPerson(ctx, trialMerge(ctx.root, a, b));
  // Lanes that clash with nobody go first; one that clashes with many goes last, so only it is updated by hand.
  const degree = new Map(rest.map((l) => [l.name, rest.filter((o) => o !== l && hard(l.head, o.head).length).length]));
  let tip = git(ctx.root, 'rev-parse', MAIN); let step = 0; let byHand = 0;
  while (rest.length) {
    const free = rest.filter((l) => !l.needs.some((n) => rest.some((r) => r.name === n || r.branch === n)));
    if (!free.length) throw new LaneError(`These wait for each other: ${rest.map((l) => l.name).join(', ')}.`);
    const next = free.map((l) => ({ l, ...trialMerge(ctx.root, tip, l.head) })).map((t) => ({ ...t, hand: needsPerson(ctx, t) }))
      .sort((a, b) => (a.hand.length - b.hand.length) || (a.conflicts.length - b.conflicts.length) || (degree.get(a.l.name) - degree.get(b.l.name)))[0];
    step += 1; rest = rest.filter((l) => l !== next.l);
    const how = next.hand.length ? `by hand first: ${next.hand.slice(0, 4).join(', ')}` : next.conflicts.length ? 'run "update" first' : 'merges cleanly';
    print(`${step}. ${next.l.name}  ${how}`);
    if (next.hand.length) byHand += 1;
    // A tree with conflict markers still stands in for "both are in", which is all the next trial needs.
    tip = git(ctx.root, ...AS_LANE, 'commit-tree', next.tree, '-p', tip, '-p', next.l.head, '-m', 'trial');
  }
  print(byHand ? `${byHand} need a hand-made merge.` : 'No hand-made merges needed.');
  return trouble || byHand || (names.length && empty.length) ? 1 : 0;
}

// ---------- done ----------

const REBUILT = /(^|\/)(node_modules|\.next|\.astro|\.turbo|dist|build|coverage|\.verify|\.cache)\/|\.tsbuildinfo$|(^|\/)next-env\.d\.ts$|^\.claude\/(sessions|state)\//;

function processesIn(dir) {
  if (process.platform !== 'linux') return [];
  return fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p) && Number(p) !== process.pid).filter((p) => {
    try { const cwd = fs.readlinkSync(`/proc/${p}/cwd`); return cwd === dir || cwd.startsWith(`${dir}/`); } catch { return false; }
  });
}

/** Every reason this lane's work could be lost or is still in use. Empty means it is safe to remove. */
export function reasonsToKeep(ctx, lane, { dropIgnored = false } = {}) {
  const cwd = lane.path; const reasons = [];
  if (path.resolve(cwd) === ctx.root) return ['it is the main checkout'];
  if (dirty(cwd)) reasons.push(nameUnsaved(cwd));
  const gitDir = path.resolve(cwd, git(cwd, 'rev-parse', '--git-dir'));
  if (['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD'].some((f) => fs.existsSync(path.join(gitDir, f)))) reasons.push('a merge or rebase is in progress');
  const branch = git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD');
  const stashes = lines(tryGit(cwd, 'stash', 'list').stdout).filter((s) => new RegExp(`[Oo]n ${branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`).test(s));
  if (stashes.length) reasons.push(`${stashes.length} stash(es) from this branch`);
  // Ignored files can be the only copy of a log or a report (Marona lost untracked diagnostics this way).
  const ignored = lines(git(cwd, ...PLAIN, 'ls-files', '--others', '--ignored', '--exclude-standard'))
    .filter((f) => !REBUILT.test(f) && !(f === '.env' && hash(fs.readFileSync(path.join(cwd, f))) === lane.env));
  if (ignored.length && !dropIgnored) reasons.push(`${ignored.length} ignored file(s) that exist only here, such as ${ignored.slice(0, 3).join(', ')} (move them, or add --drop-ignored)`);
  const hidden = lines(git(cwd, ...PLAIN, 'ls-files', '-v')).filter((l) => /^[a-zS] /.test(l) && fs.existsSync(path.join(cwd, l.slice(2))));
  if (hidden.length) reasons.push(`git was told to ignore changes in ${hidden[0].slice(2)}`);
  const running = processesIn(cwd);
  if (running.length) reasons.push(`${running.length} program(s) still running in it (${running.slice(0, 5).join(', ')})`);
  const sessions = path.join(cwd, '.claude', 'sessions');
  if (fs.existsSync(sessions) && fs.readdirSync(sessions).some((f) => f.endsWith('.lock') && Date.now() - fs.statSync(path.join(sessions, f)).mtimeMs < LIVE_HOURS * 3_600_000)) reasons.push('a Claude session used it in the last 4 hours');

  // Ask the remote itself: a local copy of a remote branch can be out of date.
  const head = git(cwd, 'rev-parse', 'HEAD');
  const remote = tryGit(cwd, 'ls-remote', 'origin', `refs/heads/${branch}`);
  if (remote.code) reasons.push('the remote did not answer, so saved work could not be confirmed');
  else if (remote.stdout.split(/\s/)[0] !== head && !inMain(cwd, head)) reasons.push('its last commits are not on the remote');
  return reasons;
}

/** `--all` means "tidy up", so it also leaves lanes someone was just handed. Naming a lane removes that one. */
function stillFresh(ctx, lane) {
  if (!lane.ready) return 'its setup has not finished';
  const young = Date.now() - Date.parse(lane.started) < LIVE_HOURS * 3_600_000;
  return young && !hasOwnCommits(ctx, lane) ? 'it was started in the last 4 hours and has no commits yet (name it to remove it)' : null;
}

function removeLane(ctx, lane, { all, dropIgnored }, print) {
  const forget = () => fs.unlinkSync(path.join(ctx.dir, `${lane.name}.json`));
  if (!fs.existsSync(lane.path)) {
    // Moved or deleted by hand: a moved folder still needs git's record of it and its database.
    forget(); print(`${lane.name}  its folder is gone; only the record was cleared.${lane.database ? ` Its database ${lane.database} is still there.` : ''}`);
    return true;
  }
  const reasons = reasonsToKeep(ctx, lane, { dropIgnored });
  if (ctx.here === path.resolve(lane.path)) reasons.push('you are inside it; run this from the main checkout');
  if (all && stillFresh(ctx, lane)) reasons.push(stillFresh(ctx, lane));
  if (reasons.length) { print(`${lane.name}  KEPT: ${reasons.join('; ')}`); return false; }
  // A linked node_modules would be followed into the folder it points at.
  const modules = path.join(lane.path, 'node_modules');
  if (fs.existsSync(modules) && fs.lstatSync(modules).isSymbolicLink()) fs.unlinkSync(modules);
  const removed = tryGit(ctx.root, 'worktree', 'remove', lane.path); // never --force: git refuses if anything appeared meanwhile
  if (removed.code) { print(`${lane.name}  KEPT: git would not remove it: ${removed.stderr.trim().slice(-200)}`); return false; }
  if (lane.database && ctx.config.database) {
    const dropped = psql(ctx, rootEnv(ctx).admin, `drop database if exists "${lane.database}" with (force)`);
    if (dropped.code) print(`${lane.name}  its database ${lane.database} could not be removed: ${dropped.stderr.trim().slice(-200)}`);
  }
  forget(); print(`${lane.name}  removed; branch ${lane.branch} is kept.`);
  return true;
}

async function done(ctx, args, print) {
  const unknown = args.filter((a) => a.startsWith('-') && !['--all', '--drop-ignored'].includes(a));
  if (unknown.length) throw new LaneError(`Unknown option ${unknown[0]}. Nothing was removed.`, 2);
  const names = args.filter((a) => !a.startsWith('-')); const all = args.includes('--all');
  const targets = all ? readLanes(ctx) : names.length ? names.map((n) => findLane(ctx, n)) : [findLane(ctx)];
  if (targets.some((t) => !t.port)) throw new LaneError('This checkout is not a lane; nothing was removed.');
  fetchMain(ctx);
  let kept = 0;
  for (const lane of targets) if (!await withLock(machineDir(), () => removeLane(ctx, lane, { all, dropIgnored: args.includes('--drop-ignored') }, print))) kept += 1;
  return kept ? 1 : 0;
}

// ---------- command line ----------

export async function main(argv, { cwd = process.cwd(), print = console.log } = {}) {
  const [command, ...args] = argv;
  if (!command || command === '--help' || command === 'help') {
    print(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 16).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return command ? 0 : 2;
  }
  const ctx = context(cwd);
  switch (command) {
    case 'start': await start(ctx, args, print); return 0;
    case 'list': list(ctx, print); return 0;
    case 'check': return check(ctx, args[0], print);
    case 'update': return update(ctx, args[0], print);
    case 'ready': return ready(ctx, args[0], print);
    case 'order': return order(ctx, args, print);
    case 'done': return done(ctx, args, print);
    case 'run': {
      const split = args.indexOf('--');
      if (split < 0 || split > 1 || !args[split + 1]) throw new LaneError('Usage: lane.mjs run [lane] -- <command>', 2);
      const lane = findLane(ctx, split ? args[0] : undefined);
      const words = args.slice(split + 1); // one word is a shell line; several are a command and its arguments, kept whole
      return (await shell(words.length > 1 ? words.map(quoted).join(' ') : words[0], { cwd: lane.path, env: envOf(ctx, lane) })).code;
    }
    default: throw new LaneError(`Unknown command "${command}". Run lane.mjs help.`, 2);
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((error) => {
    if (!(error instanceof LaneError)) throw error;
    console.error(error.message); process.exitCode = error.code;
  });
}
