#!/usr/bin/env node
/**
 * The checks CI most often fails on, in one command, before a push.
 *
 *   npm run preflight
 *
 * Runs side by side the register checks and source lints of ci.yml's `gates`
 * job, that job's own workflow tests, and the guard tests that failed most pull
 * requests between 24 November and 24 December 2026. The checks are read from
 * ci.yml, so a new one is included without editing this file. It is a shortcut,
 * not the gate: type checks, the rest of the suite and the database tests still
 * run only in CI.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Under apps/api. Ordered by how many failed pull request runs each explains; a new one goes last. */
export const GUARD_TESTS = [
  'src/lib/actionable-errors-round2.test.ts',
  'src/lib/body-reader-ratchet.test.ts',
  'src/lib/html-attribute-ratchet.test.ts',
  'src/lib/startup-migrations.test.ts',
  'src/lib/unbounded-body-reads.test.ts',
  'src/capabilities/upstream-replay-contract.test.ts',
  'src/lib/x402-eligibility.guard.test.ts',
  'src/lib/data-access-manifests.test.ts',
  'src/lib/target-status-accept.test.ts',
  'src/routes/primary-key-boundary.test.ts',
  'src/capabilities/site-access-executors.test.ts',
  'src/lib/global-response-instanceof.guard.test.ts',
];

const WRAPPER = 'node scripts/ci/run-without-docs-reads.mjs ';
const CHECK = /^npm run (?:[\w:-]+:check|gates:test)$|^npm (?:--workspace=\S+ run|run) lint:|^(?:node|npx tsx) (?:apps\/api\/)?scripts\/(?:check|guard)-[\w-]+\.(?:mjs|ts)\b/;
/** Compiles the test files, which takes longer than everything else here. */
const TOO_SLOW = /check-test-typecheck\.mjs$/;

/** The commands of the `gates` job worth running before a push. */
export function selectChecks(steps, base) {
  return steps
    .map((s) => (s.run ?? '').trim())
    .map((run) => (run.startsWith(WRAPPER) ? run.slice(WRAPPER.length) : run))
    .filter((run) => !run.includes('\n') && CHECK.test(run) && !TOO_SLOW.test(run))
    // Only the base commit comes from the workflow event.
    .map((run) => run.replace(/\$\{\{[^}]*base[^}]*\}\}/, base));
}

function run(command) {
  return new Promise((done) => {
    const started = Date.now();
    const chunks = [];
    const child = spawn(command, { cwd: ROOT, shell: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...ENV } });
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => chunks.push(d));
    child.on('error', (error) => done({ command, ok: false, output: String(error), ms: Date.now() - started }));
    child.on('close', (code) => done({ command, ok: code === 0, output: Buffer.concat(chunks).toString(), ms: Date.now() - started }));
  });
}

/** The first and last lines: scanners report at the top, test runners at the end. */
export function excerpt(output, edge = 20) {
  const lines = output.trimEnd().split('\n');
  if (lines.length <= edge * 2 + 1) return lines.join('\n');
  return [...lines.slice(0, edge), `… ${lines.length - edge * 2} more lines in the full log …`, ...lines.slice(-edge)].join('\n');
}

let ENV = {};

async function main() {
  const { gates } = yaml.load(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')).jobs;
  // The same placeholders CI uses; never a real secret.
  ENV = gates.env ?? {};
  const mergeBase = spawnSync('git', ['merge-base', 'origin/main', 'HEAD'], { cwd: ROOT, encoding: 'utf8' });
  if (mergeBase.status !== 0) {
    console.error('preflight: no common commit with origin/main; run `git fetch origin main` first');
    process.exit(1);
  }
  // Fresh worktrees have no build output, and apps/api imports strale-mcp/tools.
  if (!existsSync(join(ROOT, 'packages/mcp-server/dist'))) {
    const build = await run('npm --workspace=packages/mcp-server run build');
    if (!build.ok) {
      console.error(`preflight: could not build packages/mcp-server\n${build.output}`);
      process.exit(1);
    }
  }
  const queue = [
    `npm exec --workspace=apps/api -- vitest run ${GUARD_TESTS.join(' ')}`,
    ...selectChecks(gates.steps, mergeBase.stdout.trim()),
  ];
  const total = queue.length;
  const started = Date.now();
  const failed = [];
  await Promise.all(Array.from({ length: Math.max(2, availableParallelism() - 1) }, async () => {
    while (queue.length) {
      const result = await run(queue.shift());
      if (!result.ok) failed.push(result);
    }
  }));
  // gates:test runs the scanners again, so it repeats their failures; show it last.
  failed.sort((a, b) => a.command.includes('gates:test') - b.command.includes('gates:test'));
  const logs = failed.length ? mkdtempSync(join(tmpdir(), 'preflight-')) : null;
  failed.forEach((result, i) => {
    result.log = join(logs, `${i + 1}.log`);
    writeFileSync(result.log, result.output);
    console.log(`\n✗ ${result.command}\n${excerpt(result.output)}`);
  });
  console.log(`\npreflight: ${total - failed.length} of ${total} passed in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  for (const { command, log } of failed) console.log(`  failed: ${command}\n          full log: ${log}`);
  console.log('Only in CI: type checks, the full test suites, the database tests and the image build.');
  process.exit(failed.length ? 1 : 0);
}

// Real paths, so that starting it through a linked folder still runs it.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await main();
