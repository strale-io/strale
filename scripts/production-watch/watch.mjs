import { readFileSync } from "node:fs";
const EXPECTED_JOBS = JSON.parse(readFileSync(new URL("../../apps/api/src/lib/job-watch-contract.json", import.meta.url), "utf8"));
const KNOWN_FAILURES_URL = new URL("./known-failures.json", import.meta.url);
const JOB_ID = /^[a-z][a-z0-9-]+$/;

export function validateKnownFailures(entries, now = new Date()) {
  if (!Array.isArray(entries)) throw new Error('Invalid known failures: expected a list');
  const today = new Date(now);
  if (Number.isNaN(today.getTime())) throw new Error('Invalid known failures check date');
  today.setUTCHours(0, 0, 0, 0);
  const latest = new Date(today);
  latest.setUTCDate(latest.getUTCDate() + 45);
  const ids = new Set();
  for (const [index, entry] of entries.entries()) {
    const prefix = `Invalid known failure at index ${index}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`${prefix}: expected an object`);
    if (typeof entry.id !== 'string' || !JOB_ID.test(entry.id)) throw new Error(`${prefix}: invalid id`);
    if (['http-health', 'job-inventory', 'website-build', 'weekly-listings'].includes(entry.id)) throw new Error(`${prefix}: ${entry.id} cannot be acknowledged`);
    if (ids.has(entry.id)) throw new Error(`${prefix}: duplicate id ${entry.id}`);
    if (!Number.isInteger(entry.issue) || entry.issue <= 0) throw new Error(`${prefix}: issue must be a positive integer`);
    if (typeof entry.reason !== 'string' || !entry.reason.trim() || entry.reason.length > 200) throw new Error(`${prefix}: reason must contain 1-200 characters`);
    if (typeof entry.expires !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.expires)) throw new Error(`${prefix}: expires must be YYYY-MM-DD`);
    const expires = new Date(`${entry.expires}T00:00:00Z`);
    if (Number.isNaN(expires.getTime()) || expires.toISOString().slice(0, 10) !== entry.expires) throw new Error(`${prefix}: invalid expires date`);
    if (expires > latest) throw new Error(`${prefix}: expires more than 45 days after the check date`);
    ids.add(entry.id);
  }
  return entries;
}

export function loadKnownFailures(now = new Date()) {
  let entries;
  try { entries = JSON.parse(readFileSync(KNOWN_FAILURES_URL, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw new Error(`Invalid known failures file: ${error.message}`);
  }
  return validateKnownFailures(entries, now);
}
/** Credential-free public probes; GitHub client supplied by actions/github-script. */
export async function json(url, fetcher = fetch, timeout = 10_000) {
  const response = await fetcher(url, { signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': 'Strale/1.0 (+https://strale.dev)', 'Cache-Control': 'no-cache' } });
  if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function bounded(task, remaining) {
  if (remaining <= 0) throw new Error('Deploy budget exhausted');
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(task), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Probe deadline exceeded')), Math.min(10_000, remaining));
    })]);
  } finally { clearTimeout(timer); }
}

export async function waitForDeploy({ expected, health, head, newer, now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), budget = 1_200_000 }) {
  if (!/^[a-f0-9]{40}$/.test(expected)) throw new Error('Missing expected commit');
  const start = now();
  let served = null;
  const read = (task) => bounded(task, budget - (now() - start));
  while (now() - start < budget) {
    try {
      served = (await read(health)).commit;
      if (/^[a-f0-9]{12}$/.test(served ?? '')) {
        if (expected.startsWith(served)) return { ok: true, served, waited: now() - start };
        const latest = await read(head);
        // Compare history, not string order: production must be a descendant
        // of this push AND an ancestor of current main (intermediate deploys count).
        if (latest.startsWith(served) && await read(() => newer(expected, latest))) return { ok: true, served, waited: now() - start };
        if (await read(() => newer(expected, served)) && await read(() => newer(served, latest))) return { ok: true, served, waited: now() - start };
      }
    } catch { /* A transient health/GitHub failure consumes the same budget. */ }
    await sleep(Math.min(30_000, Math.max(0, budget - (now() - start))));
  }
  return { ok: false, served, waited: now() - start };
}

export async function ensureLabel(github, repo, name) {
  try { await github.rest.issues.getLabel({ ...repo, name }); }
  catch (error) {
    if (error.status !== 404) throw error;
    try { await github.rest.issues.createLabel({ ...repo, name, color: 'b60205' }); }
    catch (e) { if (e.status !== 422) throw e; }
  }
}

/** Pending counters share one rolling state issue; per-signal issues are
 * created only after confirmation. Workflow concurrency serializes writers. */
export async function report(github, repo, input) {
  const signals = Array.isArray(input) ? input : [input];
  const issues = await github.paginate(github.rest.issues.listForRepo, { ...repo, state: 'all', creator: 'github-actions[bot]', per_page: 100 });
  const stateTitle = '[watch-state] production-watch';
  const stateIssue = issues.find((i) => !i.pull_request && i.title === stateTitle);
  const match = /<!-- watch-state:(.*?) -->/.exec(stateIssue?.body ?? '');
  const state = match ? JSON.parse(match[1]) : {};
  let changed = false, red = false;
  for (const { label, id, ok, body, run, threshold = 1, blocksRun = true } of signals) {
    const title = `[${label}] ${id}`;
    const issue = issues.find((i) => !i.pull_request && i.title === title);
    let count = ok ? 0 : 1;
    if (threshold > 1) {
      const key = `${label}:${id}`;
      const previous = state[key];
      count = ok ? 0 : previous?.run === String(run) ? previous.count : (previous?.count ?? 0) + 1;
      if (ok && previous) { delete state[key]; changed = true; }
      if (!ok && previous?.run !== String(run)) { state[key] = { count, run: String(run) }; changed = true; }
    }
    const alert = count >= threshold;
    if (ok && (!issue || issue.state === 'closed') || !ok && !alert) continue;
    await ensureLabel(github, repo, label);
    const data = { ...repo, title, body: `<!-- watch:${count}:${run} -->\n${ok ? 'Recovered' : 'Confirmed failure'}\n\n${body}`, labels: [label] };
    if (issue) await github.rest.issues.update({ ...data, issue_number: issue.number, state: ok ? 'closed' : 'open' });
    else await github.rest.issues.create(data);
    red ||= !ok && alert && blocksRun;
  }
  if (changed) {
    const data = { ...repo, title: stateTitle, body: `<!-- watch-state:${JSON.stringify(state)} -->\nRolling pending failure counters. Per-job issues open only after confirmation.` };
    if (stateIssue) await github.rest.issues.update({ ...data, issue_number: stateIssue.number });
    else await github.rest.issues.create(data);
  }
  return red;
}

export async function deploy(github, context, wait = waitForDeploy) {
  const repo = context.repo;
  const result = await wait({ expected: context.sha,
    health: () => json('https://api.strale.io/health'),
    head: async () => (await github.rest.repos.getCommit({ ...repo, ref: 'main', request: { timeout: 10_000 } })).data.sha,
    newer: async (base, head) => {
      const resolve = async (ref) => ref.length === 12
        ? (await github.rest.repos.getCommit({ ...repo, ref, request: { timeout: 10_000 } })).data.sha : ref;
      const [fullBase, fullHead] = await Promise.all([resolve(base), resolve(head)]);
      return ['ahead', 'identical'].includes((await github.rest.repos.compareCommits({ ...repo, base: fullBase, head: fullHead, request: { timeout: 10_000 } })).data.status);
    },
  });
  let status = 'not queried (deploy live)';
  if (!result.ok) {
    try {
      const statuses = await github.paginate(github.rest.repos.listCommitStatusesForRef, { ...repo, ref: context.sha, per_page: 100, request: { timeout: 10_000 } });
      const railway = statuses.find((s) => s.context === 'Strale - strale');
      status = railway ? `${railway.state}: ${railway.description}` : 'Strale - strale: absent';
    } catch (error) { status = `status unavailable: HTTP ${error.status ?? 'unknown'}`; }
  }
  await report(github, repo, { label: 'deploy-not-live', id: 'Production deploy', ok: result.ok, run: context.runId,
    body: `Expected commit: ${context.sha}\nProduction commit: ${result.served ?? 'unavailable'}\nWaited: ${Math.round(result.waited / 1000)} seconds (20-minute budget).\nStrale - strale: ${status}\nCheck the Railway build email, deployment status, and commit status Strale - strale on this SHA.` });
  if (!result.ok) throw new Error('Deploy did not reach production within 20 minutes');
  return result;
}

export function failingJobs(data) {
  if (!Array.isArray(data?.jobs) || !data.jobs.length) throw new Error('Empty job inventory');
  const ids = new Set();
  for (const job of data.jobs) {
    if (!/^[a-z][a-z0-9-]+$/.test(job.id) || ids.has(job.id) || typeof job.ok !== 'boolean' ||
        !Number.isFinite(job.expected_interval_seconds) || job.expected_interval_seconds <= 0 ||
        !(job.last_success_age_seconds === null || Number.isFinite(job.last_success_age_seconds) && job.last_success_age_seconds >= 0) ||
        job.ok && job.last_success_age_seconds !== null && job.last_success_age_seconds > job.expected_interval_seconds * 3) throw new Error('Invalid job inventory');
    ids.add(job.id);
  }
  for (const [id, interval] of Object.entries(EXPECTED_JOBS)) {
    if (!data.jobs.some((j) => j.id === id && j.expected_interval_seconds === interval)) throw new Error("Missing expected job");
  }
  return data.jobs;
}

/** The newest finished Cloudflare Pages build of the website. Pages reports a build as a check run on
 * the commit main was at, both for a merge and for the daily rebuild, and only some commits have one.
 * Its "in progress" runs are never completed, so only finished ones count. Null: none found. */
export async function websiteBuild(github, repo) {
  const { data: commits } = await github.rest.repos.listCommits({ ...repo, sha: 'main', per_page: 40, request: { timeout: 10_000 } });
  for (const { sha } of commits) {
    const { data } = await github.rest.checks.listForRef({ ...repo, ref: sha, check_name: 'Cloudflare Pages', filter: 'all', per_page: 100, request: { timeout: 10_000 } });
    const [newest] = data.check_runs.filter((r) => ['success', 'failure', 'timed_out'].includes(r.conclusion))
      .sort((x, y) => y.started_at.localeCompare(x.started_at));
    if (newest) return { ok: newest.conclusion === 'success', sha, url: newest.details_url };
  }
  return null;
}

/** A finished build that failed is a fact, not a flaky probe, so one reading is enough to alarm. */
const websiteSignal = (build, run) => ({ label: 'production-watch', id: 'website-build', ok: build.ok, run, threshold: 1,
  body: `The newest website build (commit ${build.sha}) ${build.ok ? 'succeeded' : 'failed, so strale.io shows an older version and no website change goes live until a build succeeds'}. Build log: ${build.url}` });

const WEEKLY_LISTINGS = 'weekly-listings';
const MISSED_WEEK_DAYS = 8;
/** Whether the weekly listings check (weekly-listings.yml) has succeeded in the last eight days. A check
 * that never ran counts from the day its workflow appeared. Its alarm is an open issue, not a red run:
 * production itself is fine. */
export async function weeklyListings(github, repo, now) {
  const workflow = { ...repo, workflow_id: `${WEEKLY_LISTINGS}.yml`, request: { timeout: 10_000 } };
  const { data } = await github.rest.actions.listWorkflowRuns({ ...workflow, branch: 'main', status: 'success', per_page: 1 });
  const last = data.workflow_runs[0]?.created_at ?? (await github.rest.actions.getWorkflow(workflow)).data.created_at;
  const days = (now - new Date(last)) / 86_400_000;
  if (!Number.isFinite(days)) throw new Error('no usable date');
  return { label: 'production-watch', id: WEEKLY_LISTINGS, ok: days <= MISSED_WEEK_DAYS, threshold: 1, blocksRun: false,
    body: `The last finished check of our listings on other sites: ${last}. ${days <= MISSED_WEEK_DAYS ? 'That is in time.' : `That is more than ${MISSED_WEEK_DAYS} days ago. Open the workflow "Weekly listings" in Actions: see why it failed or whether it is switched off, and start it by hand.`}` };
}

/** Runs when Cloudflare Pages reports a build. The scheduled watch reads the same, in case that event is missed. */
export async function website(github, context) {
  const build = await websiteBuild(github, context.repo);
  if (!build) throw new Error('No finished website build found on main');
  if (await report(github, context.repo, websiteSignal(build, context.runId))) throw new Error(`The website build failed on ${build.sha}`);
}

export async function production(github, context, read = json, options = {}) {
  const now = options.now ?? new Date();
  const knownFailures = validateKnownFailures(options.knownFailures ?? loadKnownFailures(now), now);
  const acknowledgements = new Map(knownFailures.map((entry) => [entry.id, entry]));
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const signals = [];
  try {
    const health = await read('https://api.strale.io/health');
    signals.push({ id: 'http-health', ok: health.status === 'ok' });
  } catch { signals.push({ id: 'http-health', ok: false }); }
  try {
    const build = await websiteBuild(github, context.repo);
    if (build) signals.push(websiteSignal(build, context.runId));
  } catch (error) { console.warn(`Website build not checked: ${error.message}`); }
  try { signals.push({ ...await weeklyListings(github, context.repo, now), run: context.runId }); }
  catch (error) { console.warn(`Weekly listings check not looked at: ${error.message}`); }
  try {
    const jobs = failingJobs(await read('https://api.strale.io/health/jobs'));
    signals.push({ id: 'job-inventory', ok: true }, ...jobs);
    // A removed entry cannot silently close its alarm or evade the check.
    const issues = await github.paginate(github.rest.issues.listForRepo, { ...context.repo, state: 'open', creator: 'github-actions[bot]', per_page: 100 });
    for (const issue of issues) {
      const id = /^\[production-watch\] ([a-z][a-z0-9-]+)$/.exec(issue.title)?.[1];
      // Only their own reading may change these two alarms: without one they stay as they are.
      if (issue.state === 'open' && id && !['website-build', WEEKLY_LISTINGS].includes(id) && !signals.some((s) => s.id === id)) signals.push({ id, ok: false });
    }
  } catch {
    // The issue listing can fail after the inventory was read and marked ok;
    // flip that entry rather than adding a second one, whose ok:true would
    // reset the counter on every run and keep a persistent failure from alarming.
    const inventory = signals.find((s) => s.id === 'job-inventory');
    if (inventory) inventory.ok = false;
    else signals.push({ id: 'job-inventory', ok: false });
  }
  const expired = [];
  const unacknowledged = [];
  const reported = signals.map((signal) => {
    const acknowledgement = acknowledgements.get(signal.id);
    const expires = acknowledgement && new Date(`${acknowledgement.expires}T00:00:00Z`);
    const active = acknowledgement && expires >= today;
    if (signal.ok && acknowledgement) {
      const message = `Known failure ${signal.id} is now healthy; acknowledgement for issue #${acknowledgement.issue} can be removed.`;
      if (options.core) options.core.warning(message);
      else console.warn(message);
    }
    if (!signal.ok && acknowledgement && !active) expired.push(`${signal.id} (${acknowledgement.expires})`);
    if (!signal.ok && !active && signal.blocksRun !== false) unacknowledged.push(signal.id);
    if (signal.label) return signal;
    return {
      ...signal, blocksRun: !active, label: 'production-watch', run: context.runId, threshold: 2,
      body: `${signal.id}: ${signal.ok ? 'fresh' : 'unavailable or stale'}. Check /health and /health/jobs.`,
    };
  });
  const red = await report(github, context.repo, reported);
  if (red) {
    const detail = expired.length ? ` Expired acknowledgement: ${expired.join(', ')}.` : '';
    throw new Error(`Production probe failed (health and jobs: twice consecutively): ${unacknowledged.join(', ')}.${detail}`);
  }
}
