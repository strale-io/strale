import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import yaml from 'js-yaml';

const { jobs, concurrency } = yaml.load(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'));
const guard = jobs.check.steps[0];
const RESULTS = { CLASSIFY_RESULT: 'classify', GATES_RESULT: 'gates', SMOKE_RESULT: 'image-boot-smoke', API_TESTS_RESULT: 'api-tests' };
const NOT_REPEAT = "needs.classify.outputs.tested_in_queue != 'true'";
const CODE_ONLY = new Set(['SMOKE_RESULT', 'API_TESTS_RESULT']);
const gate = (docs, results) => spawnSync('bash', ['-c', guard.run], { env: { ...process.env, DOCS_ONLY: docs, ...results } });

test('the required check reads the real result of every job it stands for, and does nothing else', () => {
  assert.equal(jobs.check.if, `\${{ !cancelled() && ${NOT_REPEAT} }}`);
  assert.equal(jobs.check.steps.length, 1);
  assert.equal(guard.if, undefined);
  assert.equal(guard['continue-on-error'], undefined);
  assert.deepEqual([...jobs.check.needs].sort(), Object.values(RESULTS).sort());
  assert.equal(guard.env.DOCS_ONLY, '${{ needs.classify.outputs.docs_only }}');
  for (const [name, job] of Object.entries(RESULTS)) assert.equal(guard.env[name], `\${{ needs.${job}.result }}`);
  for (const job of Object.values(RESULTS)) {
    assert.equal(jobs[job]['continue-on-error'], undefined, job);
  }
  // Only a documentation-only change may skip the image boot and api tests on
  // a pull request. NOT_REPEAT is always true there and in the merge queue.
  assert.equal(jobs.classify.if, undefined);
  assert.equal(jobs.gates.if, NOT_REPEAT);
  assert.equal(jobs['image-boot-smoke'].if, "needs.classify.outputs.docs_only == 'false'");
  assert.equal(jobs['api-tests'].if, `needs.classify.outputs.docs_only == 'false' && ${NOT_REPEAT}`);
});

for (const docs of ['true', 'false', '']) {
  for (const name of Object.keys(RESULTS)) {
    for (const result of ['success', 'failure', 'cancelled', 'skipped', '']) {
      test(`required check: docs_only=${docs || 'unset'}, ${RESULTS[name]}=${result || 'unset'}`, () => {
        const all = Object.fromEntries(Object.keys(RESULTS).map((key) => [key, docs === 'true' && CODE_ONLY.has(key) ? 'skipped' : 'success']));
        const run = gate(docs, { ...all, [name]: result });
        const allowed = result === 'success' || (result === 'skipped' && docs === 'true' && CODE_ONLY.has(name));
        assert.equal(run.status, allowed ? 0 : 1);
        if (!allowed) assert.match(run.stdout.toString(), /::error::/);
      });
    }
  }
}

test('the api suite is split completely: every shard of the total runs', () => {
  const { shard } = jobs['api-tests'].strategy.matrix;
  const run = jobs['api-tests'].steps.map((s) => s.run ?? '').find((r) => r.includes('test:code'));
  const total = Number(run.match(/ --shard=\$\{\{ matrix\.shard \}\}\/(\d+)$/)[1]);
  assert.deepEqual(shard, Array.from({ length: total }, (_, i) => i + 1));
});

test('the database lane is split completely: every shard of the total runs', () => {
  const { matrix } = jobs['db-tests'].strategy;
  const { shard } = matrix;
  // No include or exclude, which could take a shard away again.
  assert.deepEqual(Object.keys(matrix), ['shard']);
  const step = jobs['db-tests'].steps.find((s) => (s.run ?? '').includes('integration.test.ts'));
  assert.equal(step.if, undefined);
  assert.equal(step['continue-on-error'], undefined);
  // Without it, a missing database skips every suite and the job stays green.
  assert.equal(step.env.STRALE_REQUIRE_INTEGRATION_DB, '1');
  const total = Number(step.run.match(/^npx vitest run --no-file-parallelism integration\.test\.ts --shard=\$\{\{ matrix\.shard \}\}\/(\d+)$/)[1]);
  assert.deepEqual(shard, Array.from({ length: total }, (_, i) => i + 1));
});

test('integration-db reads the real result of the database shards, and does nothing else', () => {
  const job = jobs['integration-db'];
  assert.deepEqual([...job.needs].sort(), ['classify', 'db-tests']);
  assert.equal(job.steps.length, 1);
  assert.equal(job.steps[0].if, undefined);
  assert.equal(job.steps[0]['continue-on-error'], undefined);
  assert.equal(job['continue-on-error'], undefined);
  assert.equal(jobs['db-tests']['continue-on-error'], undefined);
  assert.deepEqual(job.steps[0].env, {
    CLASSIFY_RESULT: '${{ needs.classify.result }}',
    DOCS_ONLY: '${{ needs.classify.outputs.docs_only }}',
    DB_TESTS_RESULT: '${{ needs.db-tests.result }}',
  });
  const results = ['success', 'failure', 'cancelled', 'skipped', ''];
  for (const docs of ['true', 'false', '']) for (const classify of results) for (const db of results) {
    const run = spawnSync('bash', ['-c', job.steps[0].run], { env: { ...process.env, CLASSIFY_RESULT: classify, DOCS_ONLY: docs, DB_TESTS_RESULT: db } });
    const allowed = classify === 'success' && (db === 'success' || (db === 'skipped' && docs === 'true'));
    assert.equal(run.status, allowed ? 0 : 1, `docs=${docs} classify=${classify} db=${db}`);
  }
});

test('only a newer push to the same pull request cancels a run', () => {
  assert.equal(concurrency['cancel-in-progress'], true);
  // Main and merge-queue runs fall through to the run id, which is unique.
  assert.equal(concurrency.group,
    "ci-${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || github.run_id }}");
});
