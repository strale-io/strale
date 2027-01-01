import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { GUARD_TESTS, excerpt, selectChecks } from './preflight.mjs';

const { gates } = yaml.load(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')).jobs;

test('preflight runs the cheap checks of the gates job as CI does', () => {
  const checks = selectChecks(gates.steps, 'BASE');
  // The checks that stopped the most pull requests; losing one means the
  // selection no longer reads the workflow correctly.
  for (const expected of [
    'node apps/api/scripts/check-pii.mjs --strict',
    'npm run research:check',
    'npm run notes:check',
    'npm run receipts:check',
    'npm run gates:test',
    'npm --workspace=apps/api run lint:no-bare-catch',
    'npm --workspace=apps/api run lint:upstream-catches -- --base "BASE"',
    'node apps/api/scripts/check-fetch-timeout-coverage.mjs --strict',
  ]) assert.ok(checks.includes(expected), expected);
  for (const run of checks) assert.doesNotMatch(run, /\$\{\{|\n/, 'a workflow expression a shell cannot run');
});

test('the guard tests exist', () => {
  for (const file of GUARD_TESTS) assert.ok(existsSync(new URL(`../../apps/api/${file}`, import.meta.url)), file);
});

test('a long failure is cut in the middle, a short one is not', () => {
  const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`);
  const cut = excerpt(lines.join('\n')).split('\n');
  assert.equal(cut.length, 41);
  assert.equal(cut[0], 'line 0');
  assert.equal(cut.at(-1), 'line 99');
  assert.equal(excerpt('one\ntwo\n'), 'one\ntwo');
});
