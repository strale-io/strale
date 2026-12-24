import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('ci.yml skips a job only on a proven repeat, and keeps the image build that fills the shared cache', () => {
  const skip = "needs.classify.outputs.tested_in_queue != 'true'";
  for (const [name, job] of Object.entries(jobs)) {
    if (name === 'classify') continue;
    assert.ok([job.needs].flat().includes('classify'), `${name} must wait for classify`);
    assert.equal(job.if.includes(skip), name !== 'image-boot-smoke', name);
  }
});
