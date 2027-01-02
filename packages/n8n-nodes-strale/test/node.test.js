// Offline tests for the built node. They load the compiled node and drive its
// execute() through n8n-workflow's own primitives: parameter resolution with
// NodeHelpers.getNodeParameters (defaults and displayOptions), required-field
// issues with NodeHelpers.getNodeParametersIssues, and n8n's error classes.
// HTTP goes through a recorded httpRequestWithAuthentication; nothing leaves
// the machine and no paid call is made.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { NodeHelpers, NodeApiError, NodeOperationError, Workflow } = require('n8n-workflow');

const { Strale } = require('../dist/nodes/Strale/Strale.node.js');
const { StraleApi } = require('../dist/credentials/StraleApi.credentials.js');
const { VERSION } = require('../dist/nodes/Strale/transport.js');
const pkg = require('../package.json');
const fixtures = require('./fixtures/responses.json');

const node = new Strale();
const description = node.description;

function makeNode(parameters) {
	return {
		id: 'test-node',
		name: 'Strale',
		type: 'n8n-nodes-strale.strale',
		typeVersion: 1,
		position: [0, 0],
		parameters,
		credentials: { straleApi: { id: '1', name: 'Strale account' } },
	};
}

const API_KEY = 'test-key-placeholder';
const sentKey = (call) => call.options.headers['Idempotency-Key'];
const keyIn = (text) => /Idempotency Key: ([\w-]+)$/.exec(text ?? '')?.[1];

// A minimal IExecuteFunctions. Parameter values are resolved the way n8n
// resolves them, from the node description, so a wrong default or a broken
// displayOptions rule shows up here.
function context(itemParameters, responder, { continueOnFail = false, apiKey = API_KEY } = {}) {
	const calls = [];
	const resolved = itemParameters.map((p) =>
		NodeHelpers.getNodeParameters(description.properties, p, true, false, { typeVersion: 1 }, description),
	);
	const ctx = {
		calls,
		getInputData: () => itemParameters.map(() => ({ json: {} })),
		getNodeParameter(name, itemIndex, fallback) {
			const value = resolved[itemIndex][name];
			if (value === undefined) {
				if (fallback !== undefined) return fallback;
				throw new Error(`Could not get parameter "${name}"`);
			}
			return value;
		},
		getNode: () => makeNode(itemParameters[0]),
		getCredentials: async () => ({ apiKey }),
		continueOnFail: () => continueOnFail,
		helpers: {
			async httpRequestWithAuthentication(credentialType, options) {
				calls.push({ credentialType, options });
				return responder(options, calls.length);
			},
		},
	};
	return ctx;
}

const ok = (slug) => ({ statusCode: 200, body: fixtures[slug] });
// What the API answers to a repeated key: the record of the earlier run,
// in `result` and again at the top level.
// A test in apps/api keeps this file true.
const replayed = require('../../../apps/api/src/lib/do/__fixtures__/replayed-call.json');
const collected = (slug) => {
	const { output, provenance } = fixtures[slug].result;
	const own = { capability_used: slug, output, provenance };
	return { statusCode: 200, body: { ...replayed.completed, ...own, result: { ...replayed.completed.result, ...own } } };
};
const failedReplay = { statusCode: 200, body: replayed.failed };
const bySlug = (options) =>
	options.method === 'POST' ? ok(options.body.capability_slug) : { statusCode: 404, body: {} };

test('package version and client header agree', () => {
	assert.equal(VERSION, pkg.version);
	assert.match(pkg.version, /^1\./);
});

test('package has no runtime dependencies and the built code reads no environment or files', () => {
	assert.equal(pkg.dependencies, undefined);
	assert.deepEqual(Object.keys(pkg.peerDependencies), ['n8n-workflow']);
	const walk = (dir) =>
		readdirSync(dir).flatMap((name) => {
			const full = join(dir, name);
			return statSync(full).isDirectory() ? walk(full) : full.endsWith('.js') ? [full] : [];
		});
	for (const file of walk(join(__dirname, '../dist'))) {
		const code = readFileSync(file, 'utf8');
		assert.doesNotMatch(code, /process\.env|require\("(node:)?fs"\)|require\("(node:)?child_process"\)/, file);
	}
});

test('credential authenticates with a bearer header and tests against the wallet balance', () => {
	const cred = new StraleApi();
	assert.equal(cred.name, 'straleApi');
	assert.equal(cred.authenticate.properties.headers.Authorization, '=Bearer {{$credentials.apiKey.trim()}}');
	assert.equal(cred.test.request.url, '/v1/wallet/balance');
	assert.equal(cred.test.request.method, 'GET');
	assert.equal(cred.properties[0].typeOptions.password, true);
	assert.deepEqual(description.credentials, [{ name: 'straleApi', required: true }]);
});

test('every operation returns at most ten top-level fields (n8n UX guideline)', async () => {
	const params = [
		{ resource: 'company', operation: 'lookUp', country: 'SE', registrationNumber: '5560000000' },
		{ resource: 'vatNumber', operation: 'check', vatNumber: 'SE556703748501' },
		{ resource: 'person', operation: 'screenName', name: 'Example Person' },
		{ resource: 'iban', operation: 'check', iban: 'SE4550000000058398257466' },
		{ resource: 'website', operation: 'checkUptime', website: 'example.com' },
		{ resource: 'website', operation: 'checkCertificate', website: 'example.com' },
		{ resource: 'website', operation: 'testSpeed', website: 'example.com' },
		{ resource: 'webPage', operation: 'read', address: 'example.com' },
	];
	const [items] = await node.execute.call(context(params, bySlug));
	for (const item of items) assert.ok(Object.keys(item.json).length <= 10, Object.keys(item.json).join());
});

test('description offers exactly the fixed jobs and no arbitrary-tool operation', () => {
	const operations = description.properties
		.filter((p) => p.name === 'operation')
		.flatMap((p) => p.displayOptions.show.resource.map((r) => p.options.map((o) => `${r}:${o.value}`)))
		.flat();
	assert.deepEqual(operations.sort(), [
		'company:lookUp',
		'iban:check',
		'person:screenName',
		'vatNumber:check',
		'webPage:read',
		'website:checkCertificate',
		'website:checkUptime',
		'website:testSpeed',
	]);
	assert.equal(description.usableAsTool, true);
	const names = description.properties.map((p) => p.name);
	for (const forbidden of ['slug', 'capabilitySlug', 'capability', 'inputs']) {
		assert.ok(!names.includes(forbidden), `unexpected parameter ${forbidden}`);
	}
});

test('n8n reports the registration number as a missing required parameter', () => {
	const values = NodeHelpers.getNodeParameters(
		description.properties,
		{ resource: 'company', operation: 'lookUp' },
		true,
		false,
		{ typeVersion: 1 },
		description,
	);
	const issues = NodeHelpers.getNodeParametersIssues(description.properties, makeNode(values), description);
	assert.ok(issues?.parameters?.registrationNumber, JSON.stringify(issues));
	const named = NodeHelpers.getNodeParameters(
		description.properties,
		{ resource: 'company', operation: 'lookUp', lookUpBy: 'companyName', companyName: 'Example' },
		true,
		false,
		{ typeVersion: 1 },
		description,
	);
	assert.equal(named.registrationNumber, undefined, 'hidden field must not resolve');
	assert.equal(NodeHelpers.getNodeParametersIssues(description.properties, makeNode(named), description), null);
});

test('look up a company sends one capped call with the client header and maps the result', async () => {
	const ctx = context(
		[{ resource: 'company', operation: 'lookUp', country: 'GB', registrationNumber: ' 00445790 ' }],
		bySlug,
	);
	const [[item]] = await node.execute.call(ctx);
	assert.equal(ctx.calls.length, 1);
	const { credentialType, options } = ctx.calls[0];
	assert.equal(credentialType, 'straleApi');
	assert.equal(options.method, 'POST');
	assert.equal(options.url, 'https://api.strale.io/v1/do');
	assert.deepEqual(options.qs, { src: 'n8n' });
	assert.equal(options.headers['X-Strale-Client'], `n8n-nodes-strale/${pkg.version}`);
	assert.deepEqual(options.body, {
		capability_slug: 'uk-company-data',
		inputs: { company_number: '00445790' },
		max_price_cents: 100,
		timeout_seconds: 20,
	});
	assert.deepEqual(item.pairedItem, { item: 0 });
	assert.deepEqual(item.json, {
		company_name: 'Example Company',
		registration_number: 'EXAMPLE',
		country: 'GB',
		status: 'active',
		address: 'Example address',
		source: 'Example registry',
		fetched_at: '2026-10-27T12:00:00.000Z',
		transaction_id: 'synthetic-transaction',
	});
});

test('Swedish lookups join the structured address and refuse a name before any call', async () => {
	const ctx = context([{ resource: 'company', operation: 'lookUp', country: 'SE', registrationNumber: '5560000000' }], bySlug);
	const [[item]] = await node.execute.call(ctx);
	assert.equal(ctx.calls[0].options.body.inputs.org_number, '5560000000');
	assert.equal(item.json.address, 'Example street, EXAMPLE, Example city, SE');

	const named = context(
		[{ resource: 'company', operation: 'lookUp', country: 'SE', lookUpBy: 'companyName', companyName: 'Example AB' }],
		bySlug,
	);
	await assert.rejects(node.execute.call(named), (error) => {
		assert.ok(error instanceof NodeOperationError);
		assert.match(error.message, /requires a registration number/);
		return true;
	});
	assert.equal(named.calls.length, 0);
});

test('a country that is not on the list is named, and no call is made', async () => {
	for (const input of [{ lookUpBy: 'companyName', companyName: 'Example GmbH' }, { registrationNumber: '12345' }]) {
		const ctx = context([{ resource: 'company', operation: 'lookUp', country: 'DE', ...input }], bySlug);
		await assert.rejects(node.execute.call(ctx), (error) => {
			assert.ok(error instanceof NodeOperationError);
			assert.match(error.message, /cannot look up companies in "DE"/);
			return true;
		});
		assert.equal(ctx.calls.length, 0);
	}
});

test('UK as the country means the United Kingdom, by name too', async () => {
	const ctx = context([{ resource: 'company', operation: 'lookUp', country: 'UK', lookUpBy: 'companyName', companyName: 'Example Ltd' }], bySlug);
	await node.execute.call(ctx);
	assert.equal(ctx.calls[0].options.body.capability_slug, 'uk-company-data');
	assert.equal(ctx.calls[0].options.body.inputs.company_name, 'Example Ltd');
});

// n8n saves a node without the values that equal their defaults, so a United
// Kingdom look-up saved with 1.0.0 has no country. The default must stay GB.
test('a company look-up saved with 1.0.0 without a country still asks the United Kingdom', async () => {
	const ctx = context([{ registrationNumber: '00445790' }], bySlug);
	await node.execute.call(ctx);
	assert.equal(ctx.calls[0].options.body.capability_slug, 'uk-company-data');
});

const loadCountries = async (answer) => {
	const asked = [];
	const ctx = { helpers: { httpRequest: async (options) => (asked.push(options), answer(options)) } };
	const list = await node.methods.loadOptions.loadCountries.call(ctx);
	return { asked, countries: list.map((c) => c.value) };
};

test('the country list leaves out a country whose look-up is off sale', async () => {
	const { asked, countries } = await loadCountries(({ url }) => ({
		statusCode: url.endsWith('/swedish-company-data') ? 404 : 200,
		body: {},
	}));
	assert.deepEqual(countries, ['FI', 'NO', 'GB']);
	assert.deepEqual(
		asked.map((o) => `${o.method} ${o.url}`),
		['finnish', 'norwegian', 'swedish', 'uk'].map((c) => `GET https://api.strale.io/v1/capabilities/${c}-company-data`),
	);
	assert.ok(asked.every((o) => !o.headers.Authorization), 'the list needs no key');
});

test('the country list stays whole when Strale does not answer', async () => {
	const all = ['FI', 'NO', 'SE', 'GB'];
	const down = await loadCountries(() => ({ statusCode: 503, body: '' }));
	assert.deepEqual(down.countries, all);
	const offline = await loadCountries(() => {
		throw new Error('offline');
	});
	assert.deepEqual(offline.countries, all);
});

const one = async (parameters, responder = bySlug) => {
	const ctx = context([parameters], responder);
	const [[item]] = await node.execute.call(ctx);
	const bodies = ctx.calls.filter((c) => c.options.method === 'POST').map((c) => c.options.body);
	return { json: item.json, bodies, calls: ctx.calls };
};
const evidenceOf = (source) => ({
	source,
	fetched_at: '2026-10-27T12:00:00.000Z',
	transaction_id: 'synthetic-transaction',
});

test('check an IBAN', async () => {
	const { json, bodies } = await one({ resource: 'iban', operation: 'check', iban: ' SE45 5000 0000 0583 9825 7466 ' });
	assert.deepEqual(bodies, [
		{
			capability_slug: 'iban-validate',
			inputs: { iban: 'SE45 5000 0000 0583 9825 7466' },
			max_price_cents: 100,
			timeout_seconds: 20,
		},
	]);
	assert.deepEqual(json, {
		valid: true,
		country_code: 'SE',
		bank_code: '500',
		branch_code: null,
		reason: null,
		...evidenceOf('iban-validate:algorithmic'),
	});
});

test('an IBAN that is not valid gives the reason and no bank code', async () => {
	const answer = structuredClone(fixtures['iban-validate']);
	answer.result.output = { valid: false, country_code: 'SE', bank_code: '500', error: 'Checksum failed' };
	const { json } = await one({ resource: 'iban', operation: 'check', iban: 'SE00' }, () => ({ statusCode: 200, body: answer }));
	assert.equal(json.valid, false);
	assert.equal(json.bank_code, null);
	assert.equal(json.reason, 'Checksum failed');
});

test('check a website: uptime and certificate', async () => {
	const up = await one({ resource: 'website', operation: 'checkUptime', website: 'https://example.com' });
	assert.equal(up.bodies[0].capability_slug, 'uptime-check');
	assert.deepEqual(up.bodies[0].inputs, { url: 'https://example.com' });
	assert.deepEqual(up.json, {
		status: 'up',
		status_code: 200,
		latency_ms: 123,
		final_url: 'https://example.com/',
		reason: null,
		...evidenceOf('http-check'),
	});
	const certificate = await one({ resource: 'website', operation: 'checkCertificate', website: 'https://example.com' });
	assert.equal(certificate.bodies[0].capability_slug, 'ssl-check');
	assert.deepEqual(certificate.bodies[0].inputs, { domain: 'https://example.com' });
	assert.equal(certificate.json.valid, true);
	assert.equal(certificate.json.days_until_expiry, 34);
});

test('a website that is down is a result, not an error', async () => {
	const answer = structuredClone(fixtures['uptime-check']);
	answer.result.output = { url: 'https://example.com', status: 'down', status_code: null, latency_ms: 10000, error: 'timeout' };
	const { json } = await one({ resource: 'website', operation: 'checkUptime', website: 'example.com' }, () => ({ statusCode: 200, body: answer }));
	assert.equal(json.status, 'down');
	assert.equal(json.status_code, null);
	assert.equal(json.reason, 'timeout');
});

test('a speed test gets 60 seconds, and time to be polled after that', async () => {
	const speed = { resource: 'website', operation: 'testSpeed', website: 'example.com' };
	const quick = await one(speed);
	assert.deepEqual(quick.bodies, [
		{
			capability_slug: 'page-speed-test',
			inputs: { url: 'example.com', strategy: 'mobile' },
			max_price_cents: 100,
			timeout_seconds: 60,
		},
	]);
	assert.equal(quick.calls[0].options.timeout, 70_000);
	assert.equal(quick.json.performance_score, 71);
	assert.equal(quick.json.device, 'mobile');

	// Each clock read advances 15 s, so the result arrives after the 90 s a quick check gets.
	const started = Date.now();
	let waited = 0;
	const slow = await withFastClock(15_000, () =>
		one(speed, (options, n) => {
			if (options.method === 'POST') return accepted('tx-9');
			waited = Date.now() - started;
			return {
				statusCode: 200,
				body: { ...fixtures['page-speed-test'].result, id: 'tx-9', status: n < 3 ? 'executing' : 'completed' },
			};
		}),
	);
	assert.ok(waited > 90_000, `waited ${waited} ms`);
	assert.equal(slow.json.transaction_id, 'tx-9');
	assert.equal(slow.bodies.length, 1);
});

test('read a web page', async () => {
	const { json, bodies } = await one({ resource: 'webPage', operation: 'read', address: 'https://example.com' });
	assert.equal(bodies[0].capability_slug, 'url-to-markdown');
	assert.deepEqual(bodies[0].inputs, { url: 'https://example.com' });
	assert.deepEqual(json, {
		title: 'Example Domain',
		markdown: '# Example Domain',
		word_count: 2,
		url: 'https://example.com',
		...evidenceOf('example.com'),
	});
});

test('a blank registration number is refused as a registration number, before any call', async () => {
	const ctx = context([{ resource: 'company', operation: 'lookUp', country: 'GB', registrationNumber: '   ' }], bySlug);
	await assert.rejects(node.execute.call(ctx), /Registration number must contain/);
	assert.equal(ctx.calls.length, 0);
});

test('check a VAT number', async () => {
	const ctx = context([{ resource: 'vatNumber', operation: 'check', vatNumber: 'SE556703748501' }], bySlug);
	const [[item]] = await node.execute.call(ctx);
	assert.deepEqual(ctx.calls[0].options.body.inputs, { vat_number: 'SE556703748501' });
	assert.equal(item.json.valid, false);
	assert.equal(item.json.country_code, 'SE');
	assert.equal(item.json.source, 'VIES');
});

test('screen a name runs sanctions then PEP and keeps match evidence as structured data', async () => {
	const ctx = context(
		[
			{
				resource: 'person',
				operation: 'screenName',
				name: 'Example Person',
				additionalFields: { country: 'se', birthDate: '1970-01-31' },
			},
		],
		bySlug,
	);
	const [[item]] = await node.execute.call(ctx);
	assert.deepEqual(
		ctx.calls.map((c) => c.options.body),
		[
			{
				capability_slug: 'sanctions-check',
				inputs: { name: 'Example Person', entity_type: 'person', country: 'SE', birth_date: '1970-01-31' },
				max_price_cents: 100,
				timeout_seconds: 20,
			},
			{
				capability_slug: 'pep-check',
				inputs: { name: 'Example Person', country: 'SE', date_of_birth: '1970-01-31' },
				max_price_cents: 100,
				timeout_seconds: 20,
			},
		],
	);
	assert.deepEqual(item.json, {
		name: 'Example Person',
		sanctions: {
			match_count: 0,
			matches: [],
			lists: { collection: 'example', source_count: 0, major_lists: [] },
			source: 'dilisense',
			checked_at: '2026-10-27T12:00:00.000Z',
			transaction_id: 'synthetic-transaction',
		},
		pep: {
			match_count: 0,
			matches: [],
			lists: { collection: 'example', source_count: 0, major_lists: [] },
			source: 'dilisense',
			checked_at: '2026-10-27T12:00:00.000Z',
			transaction_id: 'synthetic-transaction',
		},
	});
});

test('an invalid birth date fails as a configuration error before any billed call', async () => {
	const ctx = context(
		[{ resource: 'person', operation: 'screenName', name: 'Example Person', additionalFields: { birthDate: '1970-02-30' } }],
		bySlug,
	);
	await assert.rejects(node.execute.call(ctx), NodeOperationError);
	assert.equal(ctx.calls.length, 0);
});

test('a rejected key stops the screening before the second billed check', async () => {
	const ctx = context([{ resource: 'person', operation: 'screenName', name: 'Example Person' }], () => ({
		statusCode: 401,
		body: { error_code: 'invalid_api_key', message: 'The API key is not valid.' },
	}));
	await assert.rejects(node.execute.call(ctx), (error) => {
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.httpCode, '401');
		assert.equal(error.message, 'The API key is not valid.');
		assert.match(error.description, /Strale credential/);
		return true;
	});
	assert.equal(ctx.calls.length, 1);
});

test('a non-retryable cap surfaces the API fix text', async () => {
	const ctx = context([{ resource: 'vatNumber', operation: 'check', vatNumber: 'SE556703748501' }], () => ({
		statusCode: 429,
		body: {
			error_code: 'spend_cap_exceeded',
			message: 'Hourly spend cap reached.',
			details: { retryable: false, fix: 'Wait for the hour to pass or raise the cap.' },
		},
	}));
	await assert.rejects(node.execute.call(ctx), (error) => {
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.httpCode, '429');
		assert.equal(error.description, 'Wait for the hour to pass or raise the cap.');
		return true;
	});
});

// GET /v1/transactions/:id answers with the flat transaction record, keyed `id`
// (apps/api/src/routes/transactions.ts), not the /v1/do envelope.
const transactionRecord = (id, status, extra = {}) => ({
	id,
	type: 'capability',
	status,
	capability_slug: 'vat-validate',
	output: status === 'completed' ? fixtures['vat-validate'].result.output : null,
	provenance: status === 'completed' ? fixtures['vat-validate'].result.provenance : null,
	...extra,
});
const vatItem = [{ resource: 'vatNumber', operation: 'check', vatNumber: 'SE556703748501' }];
const accepted = (id) => ({ statusCode: 202, body: { result: { transaction_id: id, status: 'executing' } } });

// Moves the clock forward by `step` ms on every Date.now() call.
async function withFastClock(step, fn) {
	const realNow = Date.now;
	let t = realNow();
	Date.now = () => (t += step);
	try {
		return await fn();
	} finally {
		Date.now = realNow;
	}
}

test('a pending check is polled by transaction ID, never resubmitted, and keeps its ID', async () => {
	const ctx = context(vatItem, (options, n) =>
		options.method === 'POST'
			? accepted('tx-1')
			: { statusCode: 200, body: transactionRecord('tx-1', n < 3 ? 'executing' : 'completed') },
	);
	const [[item]] = await node.execute.call(ctx);
	assert.deepEqual(
		ctx.calls.map((c) => `${c.options.method} ${c.options.url}`),
		[
			'POST https://api.strale.io/v1/do',
			'GET https://api.strale.io/v1/transactions/tx-1',
			'GET https://api.strale.io/v1/transactions/tx-1',
		],
	);
	assert.equal(item.json.valid, false);
	assert.equal(item.json.source, 'VIES');
	assert.equal(item.json.transaction_id, 'tx-1');
});

test('a polled check that failed reports its fix and transaction', async () => {
	const ctx = context(vatItem, (options) =>
		options.method === 'POST'
			? accepted('tx-4')
			: {
					statusCode: 200,
					body: transactionRecord('tx-4', 'failed', { details: { fix: 'Check the VAT number format.' } }),
				},
	);
	await assert.rejects(node.execute.call(ctx), (error) => {
		assert.ok(error instanceof NodeApiError);
		assert.match(error.message, /tx-4 has not completed/);
		assert.match(error.description, /Check the VAT number format\..*tx-4/);
		return true;
	});
});

test('a check still running at the item deadline stops with its transaction, without resubmitting', async () => {
	const ctx = context(vatItem, (options) =>
		options.method === 'POST' ? accepted('tx-3') : { statusCode: 200, body: transactionRecord('tx-3', 'executing') },
	);
	await withFastClock(20_000, () =>
		assert.rejects(node.execute.call(ctx), (error) => {
			assert.ok(error instanceof NodeApiError);
			assert.match(error.message, /tx-3 has not completed/);
			assert.match(error.description, /tx-3/);
			return true;
		}),
	);
	assert.equal(ctx.calls.filter((c) => c.options.method === 'POST').length, 1);
});

test('the second screening check is not started without its full time budget', async () => {
	const ctx = context([{ resource: 'person', operation: 'screenName', name: 'Example Person' }], (options) =>
		options.method === 'POST' ? ok(options.body.capability_slug) : { statusCode: 404, body: {} },
	);
	// Each clock read advances 25 s: the first POST starts with 65 s left, the
	// second would start with 15 s, positive but under its 30 s budget.
	await withFastClock(25_000, () =>
		assert.rejects(node.execute.call(ctx), (error) => {
			assert.ok(error instanceof NodeApiError);
			assert.match(error.message, /time limit/);
			assert.match(error.description, /synthetic-transaction/);
			return true;
		}),
	);
	assert.deepEqual(
		ctx.calls.map((c) => c.options.body.capability_slug),
		['sanctions-check'],
	);
});

test('a lost connection on the billed POST says the check may have been billed', async () => {
	const ctx = context(vatItem, () => {
		throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
	});
	await assert.rejects(node.execute.call(ctx), (error) => {
		assert.ok(error instanceof NodeApiError);
		assert.match(error.message, /vat-validate check ended without a result/);
		assert.match(error.description, /may still have completed and been charged/);
		assert.equal(`${keyIn(error.description)}-vat-validate`, sentKey(ctx.calls[0]));
		return true;
	});
});

test('a PEP failure after a billed sanctions check names the sanctions transaction', async () => {
	const ctx = context([{ resource: 'person', operation: 'screenName', name: 'Example Person' }], (options) =>
		options.body.capability_slug === 'sanctions-check'
			? ok('sanctions-check')
			: { statusCode: 400, body: { error_code: 'invalid_input', message: 'The name was refused.' } },
	);
	await assert.rejects(node.execute.call(ctx), (error) => {
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.message, 'The name was refused.');
		assert.match(error.description, /synthetic-transaction/);
		return true;
	});
});

test('a failed poll names the transaction to review', async () => {
	const ctx = context(vatItem, (options) =>
		options.method === 'POST' ? accepted('tx-2') : { statusCode: 503, body: { message: 'Temporarily unavailable.' } },
	);
	await assert.rejects(node.execute.call(ctx), (error) => {
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.message, 'Temporarily unavailable.');
		assert.match(error.description, /transaction tx-2/);
		return true;
	});
	assert.equal(ctx.calls.filter((c) => c.options.method === 'POST').length, 1);
});

test('continue on fail keeps the advice and the submitted transaction IDs', async () => {
	const ctx = context(
		vatItem,
		(options) =>
			options.method === 'POST' ? accepted('tx-5') : { statusCode: 503, body: { message: 'Temporarily unavailable.' } },
		{ continueOnFail: true },
	);
	const [[item]] = await node.execute.call(ctx);
	assert.equal(item.json.error, 'Temporarily unavailable.');
	assert.deepEqual(item.json.transaction_ids, ['tx-5']);
	assert.match(item.json.description, /tx-5/);
});

test('continue on fail returns the error for one item and processes the next', async () => {
	const ctx = context(
		[
			{ resource: 'vatNumber', operation: 'check', vatNumber: 'x' },
			{ resource: 'vatNumber', operation: 'check', vatNumber: 'SE556703748501' },
		],
		bySlug,
		{ continueOnFail: true },
	);
	const [items] = await node.execute.call(ctx);
	assert.equal(items.length, 2);
	assert.match(items[0].json.error, /at least two characters/);
	assert.deepEqual(items[0].pairedItem, { item: 0 });
	assert.equal(items[1].json.valid, false);
	assert.deepEqual(items[1].pairedItem, { item: 1 });
	assert.equal(ctx.calls.length, 1);
});

test('example workflows use this node with parameters n8n resolves without issues', () => {
	const dir = join(__dirname, '../workflows');
	const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
	assert.ok(files.length >= 2);
	for (const file of files) {
		const workflow = JSON.parse(readFileSync(join(dir, file), 'utf8'));
		const strale = workflow.nodes.filter((n) => n.type === 'n8n-nodes-strale.strale');
		assert.ok(strale.length > 0, file);
		for (const n of strale) {
			assert.equal(n.typeVersion, description.version);
			assert.ok(n.credentials.straleApi, file);
			const values = NodeHelpers.getNodeParameters(description.properties, n.parameters, true, false, n, description);
			assert.equal(NodeHelpers.getNodeParametersIssues(description.properties, { ...n, parameters: values }, description), null, file);
		}
		assert.ok(workflow.connections, file);
	}
});

// ─── Nobody pays twice for one item ─────────────────────────────────────────

const personItem = [{ resource: 'person', operation: 'screenName', name: 'Example Person' }];
const withKey = (items, idempotencyKey) => items.map((item) => ({ ...item, idempotencyKey }));
const refusal = (error_code, statusCode) => ({ statusCode, body: { error_code, message: 'Refused.' } });
const networkError = (code, message = 'failed') => Object.assign(new Error(message), { code });

async function failure(ctx) {
	let error;
	try {
		await node.execute.call(ctx);
	} catch (e) {
		error = e;
	}
	assert.ok(error, 'expected an error');
	return error;
}

test('every item sends its own new key, and only in the header', async () => {
	const ctx = context([...vatItem, ...vatItem], bySlug);
	await node.execute.call(ctx);
	const [a, b] = ctx.calls.map(sentKey);
	assert.match(a, /^[\w-]{20,}-vat-validate$/);
	assert.match(b, /^[\w-]{20,}-vat-validate$/);
	assert.notEqual(a, b);
	assert.equal(ctx.calls[0].options.disableFollowRedirect, true);
});

for (const [name, answer] of [
	['a gateway error page', { statusCode: 502, body: '<html>bad gateway</html>' }],
	['a gateway error in JSON', { statusCode: 504, body: { message: 'upstream timed out' } }],
	['an unexplained server error', refusal('internal_error', 500)],
	['a cut-off result', { statusCode: 200, body: '{"result":{"transaction_id":"tx-1","ou' }],
	['an empty result', { statusCode: 200, body: {} }],
	['a redirect', { statusCode: 307, body: '' }],
]) {
	test(`${name} gives the key and says the check may have been charged`, async () => {
		const ctx = context(vatItem, () => answer);
		const error = await failure(ctx);
		assert.ok(error instanceof NodeApiError);
		assert.match(error.description, /may still have completed and been charged/);
		assert.match(error.description, /Run this item again with the same inputs and this Idempotency Key/);
		assert.doesNotMatch(error.description, /<html>/);
		assert.equal(`${keyIn(error.description)}-vat-validate`, sentKey(ctx.calls[0]));
	});
}

test('a network error that n8n wrapped in its own error is still a lost answer', async () => {
	const ctx = context(vatItem, () => {
		throw new NodeApiError(makeNode({}), networkError('ECONNRESET', `reset, sent Bearer ${API_KEY}`));
	});
	const error = await failure(ctx);
	assert.match(error.description, /ECONNRESET.*may still have completed and been charged/);
	assert.ok(keyIn(error.description));
	assert.ok(!JSON.stringify([error, error.message, error.description, error.messages]).includes(API_KEY));
});

test('a request that never left says nothing was charged', async () => {
	for (const thrown of [
		networkError('ECONNREFUSED'),
		new NodeApiError(makeNode({}), networkError('ECONNREFUSED')),
	]) {
		const error = await failure(
			context(vatItem, () => {
				throw thrown;
			}),
		);
		assert.match(error.description, /Nothing was sent, so nothing was charged/);
	}
});

test('the key of the earlier run collects its result', async () => {
	const ctx = context(withKey(vatItem, ' k-1 '), (options) => collected(options.body.capability_slug));
	const [[item]] = await node.execute.call(ctx);
	assert.equal(sentKey(ctx.calls[0]), 'k-1-vat-validate');
	assert.deepEqual(ctx.calls[0].options.body.inputs, { vat_number: 'SE556703748501' });
	assert.equal(item.json.valid, false);
});

test('a key that cannot be sent is refused before any call', async () => {
	const ctx = context(withKey(vatItem, 'k\n1'), bySlug);
	const error = await failure(ctx);
	assert.ok(error instanceof NodeOperationError);
	assert.match(error.message, /Nothing was sent/);
	assert.equal(ctx.calls.length, 0);
});

test('a check that is already running gives its key, also on a new run', async () => {
	for (const items of [vatItem, withKey(vatItem, 'k-1')]) {
		const ctx = context(items, () => refusal('request_in_progress', 409));
		const error = await failure(ctx);
		assert.match(error.description, /is still running/);
		assert.equal(`${keyIn(error.description)}-vat-validate`, sentKey(ctx.calls[0]));
	}
});

for (const pasted of ['Idempotency Key: k-1', 'idempotency_key=k-1', '"Idempotency Key: k-1"', '`k-1`', 'k-1.', '(k-1)', '<k-1>', '[k-1]', 'Key:k-1', 'key: k-1', '(Idempotency Key: k-1)', 'Idempotency Key: <k-1>']) {
	test(`the key field reads the key in ${pasted}`, async () => {
		const ctx = context(withKey(vatItem, pasted), (options) => collected(options.body.capability_slug));
		await node.execute.call(ctx);
		assert.deepEqual(ctx.calls.map(sentKey), ['k-1-vat-validate']);
	});
}

for (const pasted of ['k 1', 'my key k-1', 'Idempotency Key:', 'Idempotency Key k-1', '""', '()', 'id:k-1', 'k-1(copy)']) {
	test(`the key field refuses ${pasted} without sending`, async () => {
		const ctx = context(withKey(vatItem, pasted), bySlug);
		const error = await failure(ctx);
		assert.match(error.message, /^The Idempotency Key field must hold one key, without a label, spaces.*Nothing was sent/);
		assert.equal(ctx.calls.length, 0);
	});
}

test('the key field says that a key belongs to one item', () => {
	const field = node.description.properties.find((p) => p.name === 'idempotencyKey');
	assert.match(field.description, /with several items, run only that item/);
});

test('a repeated run that meets another error keeps its key', async () => {
	const limited = await failure(context(withKey(vatItem, 'k-1'), () => refusal('rate_limited', 429)));
	assert.match(limited.description, /earlier call may still have been charged/);
	assert.equal(keyIn(limited.description), 'k-1');
	const reused = await failure(context(withKey(vatItem, 'k-1'), () => refusal('idempotency_key_reused', 409)));
	assert.match(reused.description, /with the original inputs.*empty the Idempotency Key field/);
	assert.equal(keyIn(reused.description), 'k-1');
});

// The API sends these when it never got as far as the earlier call, so they
// have no transaction and do not say what became of it.
for (const [code, status, details] of [['execution_failed', 500], ['timeout_exceeded', 503, { postgres_code: '55P03' }]]) {
	test(`a repeated run answered by ${code} without a transaction keeps its key`, async () => {
		const answer = (details) => () => ({ statusCode: status, body: { error_code: code, message: 'Not run.', details } });
		const open = await failure(context(withKey(vatItem, 'k-1'), answer(details)));
		assert.match(open.description, /earlier call may still have been charged/);
		assert.equal(keyIn(open.description), 'k-1');
		const settled = await failure(context(withKey(vatItem, 'k-1'), answer({ transaction_id: 'tx-1' })));
		assert.doesNotMatch(`${settled.message} ${settled.description}`, /earlier call|k-1/);
	});
}

test('a slow check gives the key when it is still running or cannot be read', async () => {
	const running = context(vatItem, (options) =>
		options.method === 'POST' ? accepted('tx-3') : { statusCode: 200, body: transactionRecord('tx-3', 'executing') },
	);
	const error = await withFastClock(20_000, () => failure(running));
	assert.match(error.description, /tx-3 is still running and is already paid for/);
	assert.equal(`${keyIn(error.description)}-vat-validate`, sentKey(running.calls[0]));
	for (const answer of [{ statusCode: 503, body: '<html>' }, { statusCode: 200, body: '[' }]) {
		const ctx = context(vatItem, (options) => (options.method === 'POST' ? accepted('tx-2') : answer));
		const e = await failure(ctx);
		assert.match(e.description, /may still have completed and been charged/);
		assert.equal(`${keyIn(e.description)}-vat-validate`, sentKey(ctx.calls[0]));
	}
});

test('a second screening check that fails gives the key of the first, paid one', async () => {
	const ctx = context(personItem, (options) =>
		options.body.capability_slug === 'sanctions-check' ? ok('sanctions-check') : refusal('execution_failed', 503),
	);
	const error = await failure(ctx);
	assert.match(error.description, /earlier check of this item finished and was charged/);
	const key = keyIn(error.description);
	assert.deepEqual(ctx.calls.map(sentKey), [`${key}-sanctions-check`, `${key}-pep-check`]);
});

test('a repeated screening collects the first check and runs the second one that never ran', async () => {
	const ctx = context(withKey(personItem, 'k-1'), (options) =>
		options.body.capability_slug === 'sanctions-check' ? collected('sanctions-check') : ok('pep-check'),
	);
	const [[item]] = await node.execute.call(ctx);
	assert.equal(item.json.sanctions.match_count, 0);
	assert.equal(item.json.pep.match_count, 0);
	assert.deepEqual(ctx.calls.map(sentKey), ['k-1-sanctions-check', 'k-1-pep-check']);
});

test('a repeated item that ends without a charge keeps its key', async () => {
	const fresh = { statusCode: 200, body: { result: { status: 'failed', transaction_id: 'tx-2', output: null } } };
	const failed = await failure(context(withKey(vatItem, 'k-1'), (_options, n) => (n === 1 ? failedReplay : fresh)));
	assert.match(failed.description, /failed and was not charged\. Run this item again/);
	assert.equal(keyIn(failed.description), 'k-1');
	const always = await failure(context(withKey(vatItem, 'k-1'), () => failedReplay));
	assert.match(always.message, /To run it anew, empty the Idempotency Key field/);
	assert.equal(keyIn(always.description), 'k-1');
});

test('a new key is made without the global crypto, which Node 18 does not have', async () => {
	const own = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
	delete globalThis.crypto;
	try {
		const ctx = context(vatItem, bySlug);
		await node.execute.call(ctx);
		assert.match(sentKey(ctx.calls[0]), /^[\w-]{20,}-vat-validate$/);
	} finally {
		Object.defineProperty(globalThis, 'crypto', own);
	}
});

test('a repeated screening runs only the failed check anew', async () => {
	const ctx = context(withKey(personItem, 'k-1'), (options) => {
		const key = options.headers['Idempotency-Key'];
		if (key === 'k-1-sanctions-check') return collected('sanctions-check');
		return key === 'k-1-pep-check' ? failedReplay : ok('pep-check');
	});
	const [[item]] = await node.execute.call(ctx);
	assert.equal(item.json.pep.match_count, 0);
	assert.deepEqual(ctx.calls.map(sentKey), ['k-1-sanctions-check', 'k-1-pep-check', 'k-1-pep-check-2']);
});

test('continue on fail returns the key only when a check may have been charged', async () => {
	const unclear = context(vatItem, () => ({ statusCode: 502, body: '' }), { continueOnFail: true });
	const [[lost]] = await node.execute.call(unclear);
	assert.equal(`${lost.json.idempotency_key}-vat-validate`, sentKey(unclear.calls[0]));
	const [[refused]] = await node.execute.call(
		context(vatItem, () => refusal('invalid_input', 400), { continueOnFail: true }),
	);
	assert.equal(refused.json.idempotency_key, null);
});

test('an API key that cannot be sent is refused before any call, without quoting it', async () => {
	const ctx = context(vatItem, bySlug, { apiKey: 'test-key\nplaceholder' });
	const error = await failure(ctx);
	assert.match(error.message, /cannot be sent\. Copy it again/);
	assert.ok(!error.message.includes('placeholder'));
	assert.equal(ctx.calls.length, 0);
});

test('the credential sends the API key without surrounding whitespace', () => {
	const workflow = new Workflow({ nodes: [], connections: {}, active: false, nodeTypes: {} });
	const header = workflow.expression.getSimpleParameterValue(
		makeNode({}),
		new StraleApi().authenticate.properties.headers.Authorization,
		'internal',
		{ $credentials: { apiKey: ` ${API_KEY}\n` } },
	);
	assert.equal(header, `Bearer ${API_KEY}`);
});

test('an error of Strale that quotes the API key is shown without it', async () => {
	const error = await failure(
		context(vatItem, () => ({ statusCode: 400, body: { error_code: 'invalid_input', message: `Bad ${API_KEY}` } })),
	);
	assert.equal(error.message, 'Bad [API key]');
});
