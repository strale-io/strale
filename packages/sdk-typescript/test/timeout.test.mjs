import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Strale, TimeoutExceededError } from '../dist/index.js';

// AbortSignal.timeout() rejects fetch with a DOMException named "TimeoutError",
// not "AbortError". Before the fix that fell through to execution_failed, status 0.
test('a request timeout surfaces as timeout_exceeded (408), not a network error', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    await new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    });
  });
  const strale = new Strale({ apiKey: 'sk_test_fixture', baseUrl: 'https://example.test', timeout: 20 });
  // AbortSignal.timeout's timer is unref'd; hold the event loop open for it.
  const keepAlive = setTimeout(() => {}, 5000);
  t.after(() => clearTimeout(keepAlive));
  await assert.rejects(strale.balance(), (err) => {
    assert.ok(err instanceof TimeoutExceededError, `got ${err?.name}: ${err?.message}`);
    assert.equal(err.errorCode, 'timeout_exceeded');
    assert.equal(err.statusCode, 408);
    return true;
  });
});

test('a real network failure is still execution_failed', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
  const strale = new Strale({ apiKey: 'sk_test_fixture', baseUrl: 'https://example.test' });
  await assert.rejects(strale.balance(), (err) => err.errorCode === 'execution_failed' && err.statusCode === 0);
});
