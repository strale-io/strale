/**
 * What a client sees while the stdio server starts. Each test runs the built
 * server as a child process against a small local stand-in for the API.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../dist/server.js', import.meta.url));

/** `hang` lists path prefixes that never answer. */
async function fakeApi(t, { hang = [], failFirst = 0 } = {}) {
  const seen = [];
  const limits = [];
  const server = http.createServer((req, res) => {
    const path = req.url.split('?')[0];
    seen.push(`${req.method} ${path}`);
    if (hang.some((p) => path.startsWith(p))) return;
    if (path === '/v1/capabilities' && failFirst-- > 0) { res.writeHead(503); res.end(); return; }
    if (path === '/v1/do') req.on('data', (d) => limits.push(JSON.parse(d).max_price_cents));
    const body = path === '/v1/capabilities'
      ? { capabilities: [{ slug: 'vat-validate', name: 'VAT', description: 'Check a VAT number', category: 'validation', price_cents: 300, is_free_tier: false, input_schema: null, output_schema: null }] }
      : path === '/v1/solutions' ? { solutions: [] } : {};
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { url: `http://127.0.0.1:${server.address().port}`, seen, limits };
}

function start(t, api, env = {}) {
  const child = spawn(process.execPath, [SERVER], {
    env: { PATH: process.env.PATH, STRALE_BASE_URL: api.url, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => child.kill('SIGKILL'));
  const waiting = new Map();
  let out = '';
  const client = { child, stderr: '' };
  child.stderr.on('data', (d) => { client.stderr += d; });
  child.stdout.on('data', (d) => {
    out += d;
    const lines = out.split('\n');
    out = lines.pop();
    for (const line of lines) {
      const message = JSON.parse(line);
      waiting.get(message.id)?.(message);
    }
  });
  let id = 0;
  client.send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  client.request = (method, params, ms = 5000) => {
    const own = ++id;
    const answer = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer to ${method} in ${ms} ms`)), ms);
      waiting.set(own, (message) => { clearTimeout(timer); resolve(message.result); });
    });
    client.send({ id: own, method, params });
    return answer;
  };
  client.initialize = async () => {
    const result = await client.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    client.send({ method: 'notifications/initialized' });
    return result;
  };
  return client;
}

test('starting reads the catalogue and no trust data, so a hanging trust route cannot stop it', async (t) => {
  const api = await fakeApi(t, { hang: ['/v1/public/ops/trust/'] });
  const client = start(t, api);
  await client.initialize();
  const { tools } = await client.request('tools/list', {});
  assert.equal(tools.length, 9);
  const ping = await client.request('tools/call', { name: 'strale_ping', arguments: {} });
  assert.equal(JSON.parse(ping.content[0].text).capabilities_available, 1);
  assert.deepEqual(api.seen.sort(), ['GET /v1/capabilities', 'GET /v1/solutions']);
});

test('the price limit a call carries: the listed price, unless STRALE_MAX_PRICE_CENTS is set', async (t) => {
  for (const [value, expected, inText] of [[undefined, [300], /the tool's listed price/], ['', [300], /the tool's listed price/], ['250', [250], /250 \(€2\.50\), set by whoever runs this server/], ['no limit', [], /cannot be read/]]) {
    const api = await fakeApi(t);
    const client = start(t, api, { STRALE_API_KEY: 'sk_live_fixture', ...(value === undefined ? {} : { STRALE_MAX_PRICE_CENTS: value }) });
    await client.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    client.send({ method: 'notifications/initialized' });
    const { tools } = await client.request('tools/list', {});
    assert.match(tools.find((x) => x.name === 'strale_execute').inputSchema.properties.max_price_cents.description, inText);
    await client.request('tools/call', { name: 'strale_execute', arguments: { slug: 'vat-validate', inputs: {} } });
    assert.deepEqual(api.limits, expected, String(value));
  }
});

test('a catalogue that failed to load at start is tried again by the next call, so a paid call gets its price', async (t) => {
  for (const [failFirst, limit] of [[1, 300], [9, 1]]) {
    const api = await fakeApi(t, { failFirst });
    const client = start(t, api, { STRALE_API_KEY: 'sk_live_fixture' });
    await client.initialize();
    const run = () => client.request('tools/call', { name: 'strale_execute', arguments: { slug: 'vat-validate', inputs: {} } });
    await run();
    await run();
    assert.deepEqual(api.limits, [limit, limit]);
    // Once at start and once more: after a failed try the next comes 30 seconds later.
    assert.equal(api.seen.filter((x) => x === 'GET /v1/capabilities').length, 2);
  }
});
