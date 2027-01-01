import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Strale, StraleError, TimeoutExceededError, InvalidRequestError, ExecutionFailedError } from '../dist/index.js';

// Every answer comes from a local server over a real connection, because the
// faults are in how the client reads a broken answer.
const KEY = 'sk_live_fixture';
const RESULT = { transaction_id: 't-1', status: 'completed', price_cents: 2, output: { valid: true } };
const CALL = { capability_slug: 'vat-validate', inputs: { vat_number: 'SE1' }, max_price_cents: 10 };
const BATCH = { capability_slug: 'vat-validate', inputs: [{}], max_total_price_cents: 10 };

async function api(t, answer, options = {}) {
  const calls = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, headers: req.headers, body: body && JSON.parse(body) });
      answer(req, res);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const client = new Strale({ apiKey: KEY, baseUrl: `http://127.0.0.1:${server.address().port}`, pollInterval: 1, ...options });
  return { calls, client };
}
const json = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
};
const caught = async (promise) => {
  try { await promise; } catch (err) { return err; }
  assert.fail('the call should have failed');
};
const broken = {
  'a 200 cut off inside its JSON': [200, (_q, res) => { res.writeHead(200); res.end('{"result":{"transaction_id":"t-1","outp'); }],
  'a 200 with an empty object': [200, (_q, res) => json(res, 200, {})],
  'a gateway 502 in JSON': [502, (_q, res) => json(res, 502, { status: 'error', code: 502, message: 'Application failed to respond' })],
  'a gateway 502 with a numeric error_code': [502, (_q, res) => json(res, 502, { error_code: 502, message: 'Bad gateway' })],
  'a gateway 504 page': [504, (_q, res) => { res.writeHead(504); res.end('<html>504</html>'); }],
  'an internal_error': [500, (_q, res) => json(res, 500, { error_code: 'internal_error', message: 'Something went wrong' })],
  'a 502 that holds a transaction': [502, (_q, res) => json(res, 502, { transaction_id: 't-1', status: 'completed' })],
  'a dropped connection': [0, (req) => req.socket.destroy()],
  ...Object.fromEntries(['http://127.0.0.1:1/', 'http:foo', 'mailto:a', 'http://[::1'].map((location) => [
    `a redirect to ${location}`, [307, (_q, res) => { res.writeHead(307, { location }); res.end(); }],
  ])),
};

for (const [name, [status, answer]] of Object.entries(broken)) {
  for (const method of ['do', 'doBatch']) {
    test(`${method}: after ${name}, the error carries the key and warns of a charge`, async (t) => {
      const { calls, client } = await api(t, answer);
      const err = await caught(client[method](method === 'do' ? CALL : BATCH));
      assert.ok(err instanceof StraleError);
      assert.equal(err.statusCode, status);
      const key = err.details.idempotency_key;
      assert.ok(key);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].headers['idempotency-key'], key);
      assert.ok(err.message.endsWith(
        `The call may still have completed and been charged. Call again with the same inputs and this idempotency_key to collect the result without a second charge. idempotency_key: ${key}`,
      ), err.message);
      assert.equal(err.retryable, true);
    });
  }
}

test('only a tool whose posts are not kept says so', async (t) => {
  const slow = (req, res) => req.method === 'POST'
    ? json(res, 202, { result: { transaction_id: 't-9', status: 'executing' }, meta: {} })
    : json(res, 502, { code: 502 });
  const answers = [
    (_q, res) => json(res, 502, { code: 502 }),
    (_q, res) => json(res, 409, { error_code: 'request_in_progress', message: 'Still running.' }),
    slow,
  ];
  for (const answer of answers) {
    const { client } = await api(t, answer);
    for (const [method, call] of answer === slow ? [['do', CALL]] : [['do', CALL], ['doBatch', BATCH]]) {
      assert.match((await caught(client[method]({ ...call, capability_slug: 'hacker-news-search' }))).message, /without a second charge\. Exception: the posts this tool returns are sent once and not kept/);
      assert.doesNotMatch((await caught(client[method](call))).message, /posts/);
    }
    assert.doesNotMatch((await caught(client.do({ task: 'find posts about x', max_price_cents: 10 }))).message, /not kept/);
  }
});

test('a timeout carries the key, before the answer and in the middle of it', async (t) => {
  for (const answer of [() => {}, (_q, res) => { res.writeHead(200); res.write('{"result":'); }]) {
    const { calls, client } = await api(t, answer, { timeout: 200 });
    const err = await caught(client.do(CALL));
    assert.ok(err instanceof TimeoutExceededError, err.message);
    assert.equal(err.statusCode, 408);
    assert.match(err.message, /^No answer within 0\.2 seconds\. The call may still have completed and been charged\./);
    assert.equal(err.details.idempotency_key, calls[0].headers['idempotency-key']);
  }
});

test('the returned key collects the result', async (t) => {
  let lose = true;
  const { calls, client } = await api(t, (_q, res) => (lose ? json(res, 502, {}) : json(res, 200, { ...RESULT, meta: { idempotency_replay: true } })));
  const { details } = await caught(client.do(CALL));
  lose = false;
  const res = await client.do({ ...CALL, idempotency_key: details.idempotency_key });
  assert.deepEqual(res.output, { valid: true });
  assert.equal(calls[1].headers['idempotency-key'], calls[0].headers['idempotency-key']);
  assert.deepEqual(calls[1].body, calls[0].body);
});

test('each new call has its own key, and a key from the caller is sent as it is', async (t) => {
  const { calls, client } = await api(t, (_q, res) => json(res, 200, { result: RESULT }));
  await client.do(CALL);
  await client.do(CALL);
  await client.do({ ...CALL, idempotency_key: 'order-1' });
  const keys = calls.map((c) => c.headers['idempotency-key']);
  assert.ok(keys[0] && keys[1]);
  assert.notEqual(keys[0], keys[1]);
  assert.equal(keys[2], 'order-1');
});

test('a key is made without a global crypto object too (Node 18)', async (t) => {
  const { calls, client } = await api(t, (_q, res) => json(res, 200, { result: RESULT }));
  const own = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
  t.after(() => Object.defineProperty(globalThis, 'crypto', own));
  await client.do(CALL);
  await client.do(CALL);
  const keys = calls.map((c) => c.headers['idempotency-key']);
  assert.ok(keys[0].length >= 20, keys[0]);
  assert.notEqual(keys[0], keys[1]);
});

test('a call that never left says nothing was charged', async () => {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  await new Promise((r) => server.close(r));
  const client = new Strale({ apiKey: KEY, baseUrl: `http://127.0.0.1:${port}` });
  for (const call of [client.do(CALL), client.doBatch(BATCH)]) {
    const err = await caught(call);
    assert.equal(err.message, 'Could not reach Strale (ECONNREFUSED). Nothing was sent, so nothing was charged.');
    assert.equal(err.errorCode, 'execution_failed');
    assert.equal(err.statusCode, 0);
    assert.equal(err.details.idempotency_key, undefined);
  }
  const retry = await caught(client.do({ ...CALL, idempotency_key: 'k-1' }));
  assert.match(retry.message, /Nothing was sent this time\. An earlier call with this idempotency_key may still have been charged\..* idempotency_key: k-1$/);
});

test('a new call that is already running gives the key', async (t) => {
  const { calls, client } = await api(t, (_q, res) => json(res, 409, { error_code: 'request_in_progress', message: 'Running.', details: { fix: 'Retry with the same Idempotency-Key.' } }));
  for (const call of [() => client.do(CALL), () => client.doBatch(BATCH)]) {
    calls.length = 0;
    const err = await caught(call());
    const key = calls[0].headers['idempotency-key'];
    assert.equal(err.details.idempotency_key, key);
    assert.match(err.message, /^The call with this idempotency_key is still running\. Call again/);
    assert.ok(err.message.endsWith(`idempotency_key: ${key}`), err.message);
  }
});

test('a dry run never warns of a charge', async (t) => {
  const { client } = await api(t, (_q, res) => json(res, 502, {}));
  const err = await caught(client.do({ ...CALL, dry_run: true }));
  assert.equal(err.message, 'HTTP 502 came back without a result from Strale. Nothing was charged. Try again.');
});

test('the recorded answer of a failed call is thrown, not returned', async (t) => {
  const { client } = await api(t, (_q, res) => json(res, 200, { transaction_id: 't-1', status: 'failed', output: null, meta: { idempotency_replay: true } }));
  const err = await caught(client.do({ ...CALL, idempotency_key: 'k-1' }));
  assert.ok(err instanceof ExecutionFailedError);
  assert.equal(err.transactionId, 't-1');
  assert.match(err.message, /failed and was not charged/);
});

test('a blank or damaged idempotency_key is refused before anything is sent', async (t) => {
  const { calls, client } = await api(t, (_q, res) => json(res, 200, { result: RESULT }));
  for (const idempotency_key of ['', '  ', 'a\nb', 'k\u20131']) {
    const err = await caught(client.do({ ...CALL, idempotency_key }));
    assert.ok(err instanceof InvalidRequestError);
    assert.match(err.message, /Nothing was sent\. For a new call, leave idempotency_key out\./);
    assert.ok(await caught(client.doBatch({ ...BATCH, idempotency_key })) instanceof InvalidRequestError);
  }
  assert.equal(calls.length, 0);
});

test('an accepted call whose look-up fails still gives the key and the transaction', async (t) => {
  let lookup = (res) => json(res, 502, {});
  const { calls, client } = await api(t, (req, res) =>
    (req.method === 'POST' ? json(res, 202, { result: { transaction_id: 't-9', status: 'executing' } }) : lookup(res)), { maxPollWait: 50 });
  const lost = await caught(client.do(CALL));
  assert.equal(lost.statusCode, 502);
  lookup = (res) => json(res, 200, { id: 't-9', status: 'executing' });
  const slow = await caught(client.do(CALL));
  assert.equal(slow.errorCode, 'timeout_exceeded');
  const posts = calls.filter((c) => c.method === 'POST');
  for (const [i, err] of [lost, slow].entries()) {
    assert.match(err.message, /may still have completed and been charged/);
    assert.equal(err.details.transaction_id, 't-9');
    assert.equal(err.details.idempotency_key, posts[i].headers['idempotency-key']);
  }
});

test('a slow call is polled to its result and paid for once', async (t) => {
  const { calls, client } = await api(t, (req, res) =>
    (req.method === 'POST'
      ? json(res, 202, { result: { transaction_id: 't-9', status: 'executing' } })
      : json(res, 200, { id: 't-9', status: calls.length < 4 ? 'executing' : 'completed', capability_slug: 'document-ocr', output: { text: 'paid' } })));
  assert.deepEqual((await client.do(CALL)).output, { text: 'paid' });
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
});

test('a retry that meets another error keeps the key', async (t) => {
  const { client } = await api(t, (_q, res) => json(res, 429, { error_code: 'rate_limited', message: 'Slow down.', details: { fix: 'Wait.' } }));
  for (const call of [client.do({ ...CALL, idempotency_key: 'k-1' }), client.doBatch({ ...BATCH, idempotency_key: 'k-1' })]) {
    const err = await caught(call);
    assert.equal(err.errorCode, 'rate_limited');
    assert.equal(err.fix, 'Wait.');
    assert.equal(err.details.idempotency_key, 'k-1');
    assert.match(err.message, /^Slow down\. The earlier call may still have been charged\. .* idempotency_key: k-1$/);
  }
  assert.equal((await caught(client.do(CALL))).message, 'Slow down.');
});

test('a retry that ran and failed is settled: no reminder', async (t) => {
  const { client } = await api(t, (_q, res) => json(res, 500, { error_code: 'execution_failed', message: 'You were not charged.', details: { transaction_id: 't-1' } }));
  for (const call of [client.do({ ...CALL, idempotency_key: 'k-1' }), client.doBatch({ ...BATCH, idempotency_key: 'k-1' })]) {
    const err = await caught(call);
    assert.equal(err.message, 'You were not charged.');
    assert.deepEqual(err.details, { transaction_id: 't-1' });
  }
});

// The API sends these when it never got as far as the earlier call, so they
// have no transaction and do not say what became of it
// (solution-execute.ts, do/dispatch.ts, do-batch.ts).
const notReached = {
  'a payment that could not be taken': ['do', 500, { error_code: 'execution_failed', message: 'Failed to process payment.' }],
  'a wallet that was busy': ['do', 503, { error_code: 'timeout_exceeded', message: 'Wallet was contended by a concurrent request that took too long. Retry with backoff.', details: { postgres_code: '55P03' } }],
  'a wallet that was busy for a batch': ['doBatch', 503, { error_code: 'timeout_exceeded', message: 'The wallet was busy and the batch was not reserved or charged. Retry with backoff.', details: { postgres_code: '55P03' } }],
};
for (const [name, [method, status, body]] of Object.entries(notReached)) {
  test(`${method}: a retry answered by ${name} keeps the key`, async (t) => {
    const { client } = await api(t, (_q, res) => json(res, status, body));
    const err = await caught(client[method]({ ...(method === 'do' ? CALL : BATCH), idempotency_key: 'k-1' }));
    assert.equal(err.errorCode, body.error_code);
    assert.equal(err.details.idempotency_key, 'k-1');
    assert.ok(err.message.startsWith(`${body.message} The earlier call may still have been charged.`), err.message);
  });
}

test('a retry while the call runs, or with other inputs, points back to the same key', async (t) => {
  let code = 'request_in_progress';
  const { client } = await api(t, (_q, res) => json(res, 409, { error_code: code, message: 'Use a new key.', details: { fix: 'Send a new key.' } }));
  const running = await caught(client.do({ ...CALL, idempotency_key: 'k-1' }));
  assert.match(running.message, /^The call with this idempotency_key is still running\. Call again .* idempotency_key: k-1$/);
  code = 'idempotency_key_reused';
  const reused = await caught(client.do({ ...CALL, idempotency_key: 'k-1' }));
  assert.equal(reused.errorCode, 'idempotency_key_reused');
  assert.equal(reused.fix, undefined);
  assert.match(reused.message, /may already have been charged\. Call again with the original inputs/);
});

test('inputs that JSON cannot carry are refused before anything is sent', async (t) => {
  const { calls, client } = await api(t, (_q, res) => json(res, 200, { result: RESULT }));
  const inputs = {};
  inputs.self = inputs;
  const err = await caught(client.do({ ...CALL, inputs }));
  assert.ok(err instanceof InvalidRequestError, err.message);
  assert.match(err.message, /Nothing was sent, so nothing was charged/);
  assert.equal(calls.length, 0);
});

test('an API key with a trailing line break is trimmed', async (t) => {
  const { calls, client } = await api(t, (_q, res) => json(res, 200, { balance_cents: 1, currency: 'EUR' }), { apiKey: ` ${KEY}\r\n` });
  await client.balance();
  assert.equal(calls[0].headers.authorization, `Bearer ${KEY}`);
});

test('an API key that cannot be sent is refused without being quoted', () => {
  for (const apiKey of ['sk_live_first\nsk_live_second', 'sk_live_\u2013fixture']) {
    assert.throws(() => new Strale({ apiKey }), (err) => {
      assert.equal(err.message, 'The Strale API key contains a line break or another character that cannot be sent. Copy it again.');
      return !/sk_live/.test(err.stack);
    });
  }
  assert.throws(() => new Strale({ apiKey: ' \n' }), /apiKey is required/);
});

test('an error page that repeats the request headers is quoted without the key', async (t) => {
  const { client } = await api(t, (req, res) => json(res, 502, { sent: req.headers.authorization }));
  const err = await caught(client.balance());
  assert.match(err.message, /^HTTP 502: /);
  assert.ok(!err.message.includes(KEY), err.message);
});

test('an API error that repeats the request headers is shown without the key', async (t) => {
  const { client } = await api(t, (req, res) => {
    const sent = `Bad header ${req.headers.authorization}`;
    json(res, 401, { error_code: 'unauthorized', message: sent, details: { fix: sent, seen: [sent] } });
  });
  for (const call of [() => client.do(CALL), () => client.doBatch(BATCH), () => client.balance()]) {
    const err = await caught(call());
    assert.equal(err.message, 'Bad header Bearer [API key]');
    assert.ok(!JSON.stringify(err.details).includes(KEY), JSON.stringify(err.details));
  }
});
