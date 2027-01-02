// The fixed jobs this node offers. The company, VAT, IBAN and screening jobs
// mirror the Zapier app's job module
// (packages/zapier-strale/lib/jobs.js in the Strale repository): the same
// tools, the same inputs sent to them and the same output fields. A parity
// test holds the two together on complete responses; where a source omits a
// field, this port returns null and Zapier's may return undefined. A verified n8n package may not have runtime
// dependencies, so the definitions are ported here rather than imported.
//
// The website and web page jobs are n8n's own. There is no arbitrary-tool operation. Each job names its tools.

export interface StraleResult {
	transaction_id?: string;
	status?: string;
	output: Record<string, unknown>;
	provenance?: { source?: string; fetched_at?: string };
}

/** `seconds`: how long the tool may run, for a tool that needs more than the usual time. */
export type Execute = (
	slug: string,
	inputs: Record<string, unknown>,
	seconds?: number,
) => Promise<StraleResult>;

export class JobInputError extends Error {}

export interface CompanyRoute {
	slug: string;
	input: string;
	output: string;
	names: boolean;
}

// The editor lists the countries whose tool Strale has on sale (see loadCountries).
export const companyRoutes: Record<string, CompanyRoute> = {
	GB: { slug: 'uk-company-data', input: 'company_number', output: 'company_number', names: true },
	SE: { slug: 'swedish-company-data', input: 'org_number', output: 'org_number', names: false },
	NO: { slug: 'norwegian-company-data', input: 'org_number', output: 'org_number', names: true },
	FI: { slug: 'finnish-company-data', input: 'business_id', output: 'business_id', names: true },
};

export const jobTools: Record<string, string[]> = {
	lookUpCompany: Object.values(companyRoutes).map((route) => route.slug),
	checkVatNumber: ['vat-validate'],
	checkIban: ['iban-validate'],
	screenName: ['sanctions-check', 'pep-check'],
	checkUptime: ['uptime-check'],
	checkCertificate: ['ssl-check'],
	testSpeed: ['page-speed-test'],
	readPage: ['url-to-markdown'],
};

/** A speed test loads the page in a browser, which can take most of a minute. */
export const SPEED_TEST_SECONDS = 60;

// Countries whose bank and branch codes iban-validate reads by the national
// format. Elsewhere it takes the first four characters, which is wrong for
// e.g. BE and PL, so those codes are left empty here.
const ibanBankCodeCountries = new Set(
	['DE', 'GB', 'FR', 'SE', 'NO', 'DK', 'FI', 'NL', 'ES', 'IT', 'AT', 'CH'],
);

function requiredText(value: unknown, label: string): string {
	if (typeof value !== 'string' || value.trim().length < 2) {
		throw new JobInputError(`${label} must contain at least two characters.`);
	}
	return value.trim();
}

export function countryCode(value: unknown): string {
	const code = requiredText(value, 'Country').toUpperCase();
	if (!/^[A-Z]{2}$/.test(code)) throw new JobInputError('Use a two-letter country code.');
	return code === 'UK' ? 'GB' : code;
}

function evidence(result: StraleResult) {
	return {
		source: result.provenance?.source ?? null,
		fetched_at: result.provenance?.fetched_at ?? null,
	};
}

function text(value: unknown): string | null {
	return typeof value === 'string' ? value : null;
}

export interface LookUpCompanyInput {
	country: string;
	registrationNumber?: string;
	companyName?: string;
}

export async function lookUpCompany(input: LookUpCompanyInput, execute: Execute) {
	const code = countryCode(input.country);
	const route = companyRoutes[code];
	if (!route) {
		throw new JobInputError(`This node cannot look up companies in "${code}". Choose a country from the list.`);
	}
	const byNumber = input.registrationNumber !== undefined;
	if (byNumber && input.companyName !== undefined) {
		throw new JobInputError('Supply a registration number or a company name, not both.');
	}
	if (!byNumber && !route.names) {
		throw new JobInputError('Swedish lookup requires a registration number.');
	}
	const inputs = byNumber
		? { [route.input]: requiredText(input.registrationNumber, 'Registration number') }
		: { company_name: requiredText(input.companyName, 'Company name') };
	const result = await execute(route.slug, inputs);
	const output = result.output;
	const address = output.registered_address as
		| { street?: string; postal_code?: string; city?: string; country?: string }
		| undefined;
	return {
		company_name: text(output.company_name),
		registration_number: text(output[route.output]),
		country: code,
		status: text(output.status),
		address:
			text(output.address) ??
			(address
				? [address.street, address.postal_code, address.city, address.country]
						.filter(Boolean)
						.join(', ')
				: null),
		...evidence(result),
		transaction_id: result.transaction_id ?? null,
	};
}

export async function checkVatNumber(input: { vatNumber: string }, execute: Execute) {
	const result = await execute('vat-validate', {
		vat_number: requiredText(input.vatNumber, 'VAT number'),
	});
	const output = result.output;
	return {
		valid: output.valid ?? null,
		vat_number: output.vat_number ?? null,
		company_name: output.company_name ?? null,
		company_address: output.company_address ?? null,
		country_code: output.country_code ?? null,
		...evidence(result),
		transaction_id: result.transaction_id ?? null,
	};
}

export interface ScreenNameInput {
	name: string;
	country?: string;
	birthDate?: string;
}

export async function screenName(input: ScreenNameInput, execute: Execute) {
	const name = requiredText(input.name, 'Name');
	const context = input.country ? { country: countryCode(input.country) } : {};
	const birthDate = input.birthDate?.trim();
	if (
		birthDate &&
		(!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) ||
			Number.isNaN(Date.parse(birthDate)) ||
			new Date(birthDate).toISOString().slice(0, 10) !== birthDate)
	) {
		throw new JobInputError('Use a valid birth date in YYYY-MM-DD format.');
	}
	// Sequential: the second billable check does not start if the first fails.
	const sanctions = await execute('sanctions-check', {
		name,
		entity_type: 'person',
		...context,
		...(birthDate ? { birth_date: birthDate } : {}),
	});
	const pep = await execute('pep-check', {
		name,
		...context,
		...(birthDate ? { date_of_birth: birthDate } : {}),
	});
	const check = (result: StraleResult, timeKey: string) => ({
		match_count: result.output.match_count ?? null,
		matches: result.output.matches ?? null,
		lists: result.output.lists_queried ?? null,
		source: result.output.source ?? null,
		checked_at: result.output[timeKey] ?? null,
		transaction_id: result.transaction_id ?? null,
	});
	return {
		name,
		sanctions: check(sanctions, 'queried_at'),
		pep: check(pep, 'screened_at'),
	};
}

export async function checkIban(input: { iban: string }, execute: Execute) {
	const result = await execute('iban-validate', { iban: requiredText(input.iban, 'IBAN') });
	const output = result.output;
	const codes = output.valid && ibanBankCodeCountries.has(String(output.country_code));
	return {
		valid: output.valid ?? null,
		country_code: output.country_code || null,
		bank_code: (codes && output.bank_code) || null,
		branch_code: (codes && output.branch_code) || null,
		reason: output.error ?? null,
		...evidence(result),
		transaction_id: result.transaction_id ?? null,
	};
}

export async function checkUptime(input: { website: string }, execute: Execute) {
	const result = await execute('uptime-check', { url: requiredText(input.website, 'Website') });
	const output = result.output;
	return {
		status: output.status ?? null,
		status_code: output.status_code ?? null,
		latency_ms: output.latency_ms ?? null,
		final_url: output.final_url ?? null,
		reason: output.error ?? null,
		...evidence(result),
		transaction_id: result.transaction_id ?? null,
	};
}

export async function checkCertificate(input: { website: string }, execute: Execute) {
	const result = await execute('ssl-check', { domain: requiredText(input.website, 'Website') });
	const output = result.output;
	return {
		valid: output.valid ?? null,
		domain: output.domain ?? null,
		issuer: output.issuer ?? null,
		valid_from: output.valid_from ?? null,
		valid_to: output.valid_to ?? null,
		days_until_expiry: output.days_until_expiry ?? null,
		...evidence(result),
		transaction_id: result.transaction_id ?? null,
	};
}

export async function testSpeed(input: { website: string; device: string }, execute: Execute) {
	const result = await execute(
		'page-speed-test',
		{ url: requiredText(input.website, 'Website'), strategy: input.device },
		SPEED_TEST_SECONDS,
	);
	const output = result.output;
	return {
		performance_score: output.performance_score ?? null,
		grade: output.grade ?? null,
		device: output.strategy ?? null,
		final_url: output.final_url ?? null,
		metrics: output.metrics ?? null,
		opportunities: output.opportunities ?? null,
		...evidence(result),
		transaction_id: result.transaction_id ?? null,
	};
}

export async function readPage(input: { address: string }, execute: Execute) {
	const result = await execute('url-to-markdown', { url: requiredText(input.address, 'Address') });
	const output = result.output;
	return {
		title: output.title ?? null,
		markdown: output.markdown ?? null,
		word_count: output.word_count ?? null,
		url: output.url ?? null,
		...evidence(result),
		transaction_id: result.transaction_id ?? null,
	};
}
