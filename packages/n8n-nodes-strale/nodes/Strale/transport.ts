import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';

import {
	cleanApiKey,
	errorOnRetry,
	idempotencyKeyFor,
	isAlreadyRunning,
	isFailedReplay,
	lostAnswer,
	mayHaveBeenCharged,
	neverSent,
	nothingWasSent,
	saysWhatHappened,
	stillRunning,
	strangeAnswer,
	withoutApiKey,
} from './chargeSafety';
import type { StraleResult } from './jobs';

// Kept equal to package.json's version by the test suite. Reading
// package.json at runtime would be file access, which verified nodes avoid.
export const VERSION = '1.1.0';
export const CLIENT = `n8n-nodes-strale/${VERSION}`;
export const BASE_URL = 'https://api.strale.io';

// Every check is capped at one euro and asks Strale to finish within 20 s.
// A tool that needs longer says so. A check still running after that is polled
// until this item's deadline.
export const MAX_PRICE_CENTS = 100;
const EXECUTION_TIMEOUT_SECONDS = 20;
// Long enough for both screening checks to be polled to completion.
export const ITEM_DEADLINE_MS = 90_000;
// Time a POST is allowed: the requested execution time plus network margin.
const postBudget = (seconds: number) => (seconds + 10) * 1_000;
const POST_BUDGET_MS = postBudget(EXECUTION_TIMEOUT_SECONDS);
// Time given to a tool that needs longer, its waiting included.
const slowDeadline = (seconds: number) => 2 * postBudget(seconds);
const POLL_INTERVAL_MS = 1_000;
// How many recorded failures of one check a repeated item steps over.
const MAX_ATTEMPTS = 10;

const AGAIN = 'Run this item again';
const COLLECT = `${AGAIN} with the same inputs and this idempotency_key to use anything an earlier run already paid for.`;
const EARLIER_CHECK_PAID = `An earlier check of this item finished and was charged. ${AGAIN} with the same inputs and this idempotency_key to use its result without a second charge.`;

interface ErrorBody {
	error_code?: string;
	message?: string;
	retryable?: boolean;
	details?: { fix?: string; next_step?: string; retryable?: boolean };
}

interface Answer {
	statusCode: number;
	body: unknown;
}

function asObject(value: unknown): IDataObject {
	return value && typeof value === 'object' ? (value as IDataObject) : {};
}

async function send(
	ctx: IExecuteFunctions,
	method: IHttpRequestMethods,
	path: string,
	timeout: number,
	paid?: { body: IDataObject; idempotencyKey: string },
): Promise<Answer> {
	const options: IHttpRequestOptions = {
		method,
		url: `${BASE_URL}${path}`,
		qs: { src: 'n8n' },
		headers: {
			'X-Strale-Client': CLIENT,
			...(paid ? { 'Idempotency-Key': paid.idempotencyKey } : {}),
		},
		json: true,
		timeout,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		...(paid ? { body: paid.body, disableFollowRedirect: true } : {}),
	};
	return (await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'straleApi', options)) as Answer;
}

/**
 * Whether Strale has a tool on sale. Free, and needs no key. Only a clear
 * "no such tool" counts as no: when Strale does not answer, the choice stays.
 */
export async function isOnSale(ctx: ILoadOptionsFunctions, slug: string): Promise<boolean> {
	try {
		const answer = (await ctx.helpers.httpRequest({
			method: 'GET',
			url: `${BASE_URL}/v1/capabilities/${encodeURIComponent(slug)}`,
			qs: { src: 'n8n' },
			headers: { 'X-Strale-Client': CLIENT },
			json: true,
			timeout: 10_000,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		})) as Answer;
		return answer.statusCode !== 404;
	} catch {
		return true;
	}
}

/** The error of a failed request, which n8n may have wrapped in its own error. */
function transportError(error: unknown): unknown {
	if (!(error instanceof NodeApiError)) return error;
	// n8n keeps the code of a network error (ECONNRESET) in httpCode.
	const code = error.httpCode ?? undefined;
	return code && /^[A-Z]/.test(code) ? { code, name: error.name, cause: error.cause } : (error.cause ?? error);
}

/**
 * The paid checks of one item. They share one idempotency key: each check
 * sends it with its own name added. An item that ends without a result gives
 * the key, and the same item run again with it collects what was already paid
 * for and runs only what is missing.
 */
export class PaidItem {
	/** The Strale transactions of this item, to name them in an error. */
	readonly transactions: string[] = [];

	/** The key to repeat this item with, once a check may have been charged. */
	keyToRepeat: string | null = null;

	private deadline = Date.now() + ITEM_DEADLINE_MS;

	private paid = false;

	private constructor(
		private readonly ctx: IExecuteFunctions,
		private readonly itemIndex: number,
		private readonly apiKey: string,
		private readonly key: string,
		private readonly repeated: boolean,
	) {}

	/** `given`: the Idempotency Key field. Empty means that no key was given. */
	static async start(ctx: IExecuteFunctions, itemIndex: number, given: string): Promise<PaidItem> {
		try {
			const key = pastedKey(given);
			const credentials = await ctx.getCredentials('straleApi', itemIndex);
			const apiKey = cleanApiKey(String(credentials.apiKey ?? ''));
			return new PaidItem(ctx, itemIndex, apiKey, idempotencyKeyFor(key), key !== undefined);
		} catch (error) {
			throw new NodeOperationError(ctx.getNode(), label((error as Error).message), { itemIndex });
		}
	}

	/** Runs one check and returns its completed result. */
	async check(
		slug: string,
		inputs: IDataObject,
		seconds = EXECUTION_TIMEOUT_SECONDS,
	): Promise<StraleResult> {
		if (seconds > EXECUTION_TIMEOUT_SECONDS) {
			this.deadline = Math.max(this.deadline, Date.now() + slowDeadline(seconds));
		}
		for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
			// A billed check is only started when it has its full time budget, so the
			// client never gives up on a call the server is still running and billing.
			if (this.deadline - Date.now() < postBudget(seconds)) {
				throw this.stop('The time limit for this item was reached before the next check could start.');
			}
			const suffix = attempt === 1 ? '' : `-${attempt}`;
			const body = await this.post(slug, inputs, seconds, `${this.key}-${slug}${suffix}`);
			// The earlier run of this check failed and was not charged: run it anew.
			if (isFailedReplay(body)) continue;
			// A repeated key is answered with the flat record of the earlier run.
			const result = await this.finish(asObject(body.result ?? body));
			this.paid = true;
			return result;
		}
		throw this.stop(
			'This check failed each time it ran with this idempotency_key, and those runs were not charged. To run it anew, empty the idempotency_key field.',
		);
	}

	/** Sends a check and returns an answer that says what happened to it. */
	private async post(
		slug: string,
		inputs: IDataObject,
		seconds: number,
		idempotencyKey: string,
	): Promise<IDataObject> {
		const timeout = this.timeout(postBudget(seconds));
		let answer: Answer;
		try {
			answer = await send(this.ctx, 'POST', '/v1/do', timeout, {
				idempotencyKey,
				body: {
					capability_slug: slug,
					inputs,
					max_price_cents: MAX_PRICE_CENTS,
					timeout_seconds: seconds,
				},
			});
		} catch (thrown) {
			const cause = transportError(thrown);
			if (neverSent(cause)) {
				const advice = nothingWasSent(cause, this.repeated, AGAIN);
				if (this.repeated) throw this.error('Could not reach Strale.', advice, { withKey: true });
				throw this.stop('Could not reach Strale.', advice);
			}
			throw this.unclear(slug, lostAnswer(cause, timeout));
		}

		const { statusCode } = answer;
		// Strale refuses these before it runs a check.
		const refused = statusCode === 401 || statusCode === 429;
		if (!refused && !saysWhatHappened(statusCode, answer.body)) {
			throw this.unclear(slug, strangeAnswer(statusCode));
		}
		const body = asObject(answer.body);
		if (statusCode < 400) return body;

		const code = (body as ErrorBody).error_code ?? '';
		const retry = this.repeated || isAlreadyRunning(code) ? errorOnRetry(code, body.details, AGAIN) : null;
		if (retry?.replaces) {
			throw this.error(
				isAlreadyRunning(code) ? 'This check is still running.' : 'This key belongs to other inputs.',
				isAlreadyRunning(code)
					? retry.note
					: `${retry.note} To run a new paid check, empty the idempotency_key field.`,
				{ withKey: true, httpCode: String(statusCode) },
			);
		}
		if (retry) throw this.refusal(answer, retry.note);
		throw this.refusal(answer, this.paid ? `${EARLIER_CHECK_PAID} ${this.review()}` : undefined);
	}

	/** Waits for a check that is still running. Polling never sends it again. */
	private async finish(first: IDataObject): Promise<StraleResult> {
		let result = first;
		const id = typeof result.transaction_id === 'string' ? result.transaction_id : undefined;
		if (id) this.transactions.push(id);
		while (result.status === 'executing' && id && Date.now() < this.deadline - 1_500) {
			await sleep(POLL_INTERVAL_MS);
			// Running the item without its key would repeat the billed POST, so every
			// failure to read the result carries the key.
			const advice = mayHaveBeenCharged(`Strale transaction ${id} was accepted.`, AGAIN);
			let answer: Answer;
			try {
				// GET /v1/transactions/:id answers with the flat transaction record.
				answer = await send(
					this.ctx,
					'GET',
					`/v1/transactions/${encodeURIComponent(id)}`,
					this.timeout(),
				);
			} catch {
				throw this.error('The submitted check could not be read.', advice, { withKey: true });
			}
			if (answer.statusCode >= 400) throw this.refusal(answer, advice);
			result = asObject(answer.body);
		}
		if (result.status === 'completed' && result.output) {
			return { ...(result as unknown as StraleResult), transaction_id: id };
		}

		const message = `Strale transaction ${id ?? '(ID unavailable)'} has not completed successfully.`;
		if (result.status === 'failed') {
			const fix = asObject(result.details).fix;
			throw this.stop(
				message,
				[fix ? String(fix) : undefined, `Strale transaction ${id ?? '(ID unavailable)'} failed and was not charged.`]
					.filter(Boolean)
					.join(' '),
			);
		}
		throw this.error(
			message,
			id && result.status === 'executing'
				? stillRunning(`Strale transaction ${id} is still running and is already paid for.`, AGAIN)
				: mayHaveBeenCharged(id ? `The result of Strale transaction ${id} is missing.` : 'The result is missing.', AGAIN),
			{ withKey: true },
		);
	}

	private timeout(budget = POST_BUDGET_MS): number {
		return Math.max(1, Math.min(budget, this.deadline - Date.now()));
	}

	/** For an answer that does not say whether the check ran. */
	private unclear(slug: string, what: string): NodeApiError {
		return this.error(
			`The ${slug} check ended without a result.`,
			[mayHaveBeenCharged(what, AGAIN), this.review()].filter(Boolean).join(' '),
			{ withKey: true },
		);
	}

	/** Ends the item on something that was not charged itself. A repeated item keeps its key. */
	private stop(message: string, description?: string): NodeApiError {
		let collect: string | undefined;
		if (this.paid) collect = `${EARLIER_CHECK_PAID} ${this.review()}`;
		else if (this.repeated) collect = COLLECT;
		return this.error(message, [description, collect].filter(Boolean).join(' ') || undefined, {
			withKey: collect !== undefined,
		});
	}

	/** Strale's own error. A `note` says what may have been charged, and brings the key. */
	private refusal({ statusCode, body }: Answer, note?: string): NodeApiError {
		const error = asObject(body) as ErrorBody;
		const auth =
			statusCode === 401 ||
			['invalid_api_key', 'invalid_key', 'key_revoked', 'key_expired'].includes(error.error_code ?? '');
		return this.error(
			error.message ?? 'Strale could not complete this request.',
			[
				error.details?.fix ?? error.details?.next_step,
				auth ? 'Check the API key in your Strale credential.' : undefined,
				note,
			]
				.filter(Boolean)
				.join(' ') || undefined,
			{ withKey: note !== undefined, httpCode: String(statusCode) },
		);
	}

	private named(): string {
		return `${this.transactions.length > 1 ? 'transactions' : 'transaction'} ${this.transactions.join(', ') || '(ID unavailable)'}`;
	}

	private review(): string {
		return this.transactions.length ? `Finished so far: Strale ${this.named()}.` : '';
	}

	private error(
		message: string,
		description: string | undefined,
		{ withKey, httpCode }: { withKey: boolean; httpCode?: string },
	): NodeApiError {
		if (withKey) this.keyToRepeat = this.key;
		const clean = (text: string) => withoutApiKey(label(text), this.apiKey);
		const text = description ? clean(description) : undefined;
		// Built from words only: the original error can hold the request's headers.
		return new NodeApiError(this.ctx.getNode(), { message: clean(message) } as JsonObject, {
			itemIndex: this.itemIndex,
			message: clean(message),
			httpCode,
			description: withKey ? `${text} Idempotency Key: ${this.key}` : text,
		});
	}
}

const KEY_FIELD_REFUSED =
	'The idempotency_key field must hold one key, without a label, spaces, line breaks, colons or brackets. Nothing was sent. Paste only the key from the earlier error, or empty the field for a new paid run.';

/**
 * The key in the Idempotency Key field, also when it was pasted with its
 * label, quotes or brackets. Undefined when the field is empty.
 */
function pastedKey(value: string): string | undefined {
	const field = value.trim();
	if (!field) return undefined;
	const key = field
		.replace(/^["'`(<[{]*(?:idempotency[\s_-]*)?key["'`]*\s*[:=]\s*/i, '')
		.replace(/^["'`(<[{]+|["'`)>\]}.,;]+$/g, '');
	if (!key || /[\s:=()<>[\]{}"'`]/.test(key)) throw new Error(KEY_FIELD_REFUSED);
	return key;
}

/** The user sees the name of the field, not of the parameter. */
function label(text: string): string {
	return text.split('idempotency_key').join('Idempotency Key');
}
