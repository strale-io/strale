import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { testedInQueue } from './queue-tested.mjs';

const sha = 'a'.repeat(40);
const run = { event: 'merge_group', head_sha: sha, path: '.github/workflows/ci.yml', status: 'completed', conclusion: 'success' };
const { jobs } = yaml.load(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'));

test('a push of a commit the queue passed is not tested again', () => {
  assert.equal(testedInQueue({ event: 'push', sha, runs: [run] }), true);
});

for (const [name, change] of Object.entries({
  'another commit': { head_sha: 'b'.repeat(40) },
  'a failed run': { conclusion: 'failure' },
  'a cancelled run': { conclusion: 'cancelled' },
  'a run still going': { status: 'in_progress', conclusion: null },
  'a pull request run': { event: 'pull_request' },
  'another workflow': { path: '.github/workflows/other.yml' },
})) test(`${name} proves nothing`, () => {
  assert.equal(testedInQueue({ event: 'push', sha, runs: [{ ...run, ...change }] }), false);
});

test('no run, no sha, or any event but a push means test everything', () => {
  assert.equal(testedInQueue({ event: 'push', sha, runs: [] }), false);
  assert.equal(testedInQueue({ event: 'push', sha, runs: undefined }), false);
  assert.equal(testedInQueue({ event: 'push', sha: undefined, runs: [{ ...run, head_sha: undefined }] }), false);
  for (const event of ['pull_request', 'merge_group']) assert.equal(testedInQueue({ event, sha, runs: [run] }), false);
});

// Run the script as CI does, with a stand-in `gh` that prints `reply` or fails.
function verdict(event, reply) {
  const dir = mkdtempSync(join(tmpdir(), 'queue-tested-'));
  try {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    writeFileSync(join(dir, 'reply.json'), reply ?? '');
    writeFileSync(join(dir, 'gh'), reply === null ? '#!/bin/sh\nexit 1\n' : `#!/bin/sh\ncat '${dir}/reply.json'\n`, { mode: 0o755 });
    execFileSync(process.execPath, [fileURLToPath(new URL('./queue-tested.mjs', import.meta.url))], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_EVENT_NAME: event, GITHUB_SHA: sha, GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: output },
      stdio: 'pipe',
    });
    return readFileSync(output, 'utf8');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('the script says "true" only for a push the queue passed', () => {
  const passed = JSON.stringify({ workflow_runs: [run] });
  assert.equal(verdict('push', passed), 'tested_in_queue=true\n');
  assert.equal(verdict('pull_request', passed), 'tested_in_queue=false\n');
  assert.equal(verdict('merge_group', passed), 'tested_in_queue=false\n');
  assert.equal(verdict('push', null), 'tested_in_queue=false\n', 'a failed lookup');
  assert.equal(verdict('push', 'not json'), 'tested_in_queue=false\n', 'an unreadable answer');
});

test('classify takes the verdict from the script and may read past runs', () => {
  const { classify } = jobs;
  assert.equal(classify.outputs.tested_in_queue, '${{ steps.queue.outputs.tested_in_queue }}');
  assert.deepEqual(classify.permissions, { contents: 'read', actions: 'read' });
  const step = classify.steps.find((s) => s.id === 'queue');
  assert.equal(step.run, 'node scripts/ci/queue-tested.mjs');
  assert.equal(step.if, undefined);
});

test('ci.yml skips a job only on a proven repeat, and keeps the image build that fills the shared cache', () => {
  const skip = "needs.classify.outputs.tested_in_queue != 'true'";
  for (const [name, job] of Object.entries(jobs)) {
    if (name === 'classify') continue;
    assert.ok([job.needs].flat().includes('classify'), `${name} must wait for classify`);
    assert.equal(job.if.includes(skip), name !== 'image-boot-smoke', name);
  }
  // Branch protection requires integration-db, and a skipped job counts as passed.
  assert.equal(jobs['integration-db'].if, `\${{ !cancelled() && ${skip} }}`);
  assert.equal(jobs['db-tests'].if, `needs.classify.outputs.docs_only == 'false' && ${skip}`);
});
