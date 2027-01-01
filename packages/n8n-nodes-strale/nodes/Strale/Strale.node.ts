import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	checkCertificate,
	checkIban,
	checkUptime,
	checkVatNumber,
	companyRoutes,
	JobInputError,
	lookUpCompany,
	readPage,
	screenName,
	testSpeed,
} from './jobs';
import type { Execute } from './jobs';
import { isOnSale, PaidItem } from './transport';

const countries: INodePropertyOptions[] = [
	{ name: 'Finland', value: 'FI' },
	{ name: 'Norway', value: 'NO' },
	{ name: 'Sweden', value: 'SE' },
	{ name: 'United Kingdom', value: 'GB' },
];

const rerunNotice =
	'A check that gives an answer is billed to your Strale wallet, unless its tool is free and you have free calls left this month. Retrying or rerunning a workflow repeats its checks and their charges, unless you fill in the Idempotency Key of the earlier run.';

export class Strale implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Strale',
		name: 'strale',
		icon: { light: 'file:strale.svg', dark: 'file:strale.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["resource"] + ": " + $parameter["operation"]}}',
		description: 'Look up companies, check VAT numbers, IBANs and websites, read web pages and screen names with Strale',
		defaults: {
			name: 'Strale',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'straleApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: rerunNotice,
				name: 'billingNotice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Company', value: 'company' },
					{ name: 'IBAN', value: 'iban' },
					{ name: 'Person', value: 'person' },
					{ name: 'VAT Number', value: 'vatNumber' },
					{ name: 'Web Page', value: 'webPage' },
					{ name: 'Website', value: 'website' },
				],
				default: 'company',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['company'] } },
				options: [
					{
						name: 'Look Up',
						value: 'lookUp',
						description: 'Look up a company in its national business registry',
						action: 'Look up company',
					},
				],
				default: 'lookUp',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['vatNumber'] } },
				options: [
					{
						name: 'Check',
						value: 'check',
						description: 'Check an EU VAT number and return the registered name and address where available',
						action: 'Check VAT number',
					},
				],
				default: 'check',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['person'] } },
				options: [
					{
						name: 'Screen Name',
						value: 'screenName',
						description:
							'Screen a person name against sanctions and politically exposed person lists',
						action: 'Screen person name',
					},
				],
				default: 'screenName',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['iban'] } },
				options: [
					{
						name: 'Check',
						value: 'check',
						description:
							'Check the length and check digits of an IBAN. Does not show whether the account is open or who owns it.',
						action: 'Check IBAN',
					},
				],
				default: 'check',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['website'] } },
				options: [
					{
						name: 'Check Certificate',
						value: 'checkCertificate',
						description: 'Check whether the security certificate is valid and when it expires',
						action: 'Check website certificate',
					},
					{
						name: 'Check Uptime',
						value: 'checkUptime',
						description: 'Check whether the website answers now, and how fast',
						action: 'Check website uptime',
					},
					{
						name: 'Test Speed',
						value: 'testSpeed',
						description: 'Test how fast a page loads. Takes up to a minute or so.',
						action: 'Test website speed',
					},
				],
				default: 'checkUptime',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['webPage'] } },
				options: [
					{
						name: 'Read',
						value: 'read',
						description: 'Read a public web page and return its text as Markdown',
						action: 'Read web page',
					},
				],
				default: 'read',
			},
			{
				displayName: 'Country Name or ID',
				name: 'country',
				type: 'options',
				displayOptions: { show: { resource: ['company'], operation: ['lookUp'] } },
				typeOptions: { loadOptionsMethod: 'loadCountries' },
				default: 'GB',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				displayName: 'Look Up By',
				name: 'lookUpBy',
				type: 'options',
				displayOptions: { show: { resource: ['company'], operation: ['lookUp'] } },
				options: [
					{ name: 'Registration Number', value: 'registrationNumber' },
					{
						name: 'Company Name',
						value: 'companyName',
						description: 'Available for Finland, Norway and the United Kingdom',
					},
				],
				default: 'registrationNumber',
			},
			{
				displayName: 'Registration Number',
				name: 'registrationNumber',
				type: 'string',
				required: true,
				displayOptions: {
					show: { resource: ['company'], operation: ['lookUp'], lookUpBy: ['registrationNumber'] },
				},
				default: '',
				placeholder: 'e.g. 00445790',
				description:
					'For example a company number (GB), organisation number (NO) or business ID (FI)',
			},
			{
				displayName: 'Company Name',
				name: 'companyName',
				type: 'string',
				required: true,
				displayOptions: {
					show: { resource: ['company'], operation: ['lookUp'], lookUpBy: ['companyName'] },
				},
				default: '',
				description:
					'Returns the best match from the registry. Check the returned registration number before relying on it.',
			},
			{
				displayName: 'VAT Number',
				name: 'vatNumber',
				type: 'string',
				required: true,
				displayOptions: { show: { resource: ['vatNumber'], operation: ['check'] } },
				default: '',
				placeholder: 'e.g. SE556703748501',
				description: 'EU VAT number including its two-letter country prefix',
			},
			{
				displayName: 'IBAN',
				name: 'iban',
				type: 'string',
				required: true,
				displayOptions: { show: { resource: ['iban'], operation: ['check'] } },
				default: '',
				placeholder: 'e.g. GB82 WEST 1234 5698 7654 32',
			},
			{
				displayName: 'Website',
				name: 'website',
				type: 'string',
				required: true,
				displayOptions: {
					show: { resource: ['website'], operation: ['checkCertificate', 'checkUptime', 'testSpeed'] },
				},
				default: '',
				placeholder: 'e.g. https://example.com',
			},
			{
				displayName: 'Device',
				name: 'device',
				type: 'options',
				displayOptions: { show: { resource: ['website'], operation: ['testSpeed'] } },
				options: [
					{ name: 'Desktop', value: 'desktop' },
					{ name: 'Phone', value: 'mobile' },
				],
				default: 'mobile',
				description: 'The kind of device the test simulates',
			},
			{
				displayName: 'Address',
				name: 'address',
				type: 'string',
				required: true,
				displayOptions: { show: { resource: ['webPage'], operation: ['read'] } },
				default: '',
				placeholder: 'e.g. https://example.com/about',
				description: 'Address of a public page. A page that blocks automated reading gives an error.',
			},
			{
				displayName: 'Name',
				name: 'name',
				type: 'string',
				required: true,
				displayOptions: { show: { resource: ['person'], operation: ['screenName'] } },
				default: '',
				description:
					'Full name of the person. Potential matches are returned for you to review; they do not establish identity.',
			},
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				displayOptions: { show: { resource: ['person'], operation: ['screenName'] } },
				default: {},
				options: [
					{
						displayName: 'Country',
						name: 'country',
						type: 'string',
						default: '',
						placeholder: 'e.g. SE',
						description:
							'Two-letter country code, returned as context. It does not narrow the matches.',
					},
					{
						displayName: 'Date of Birth',
						name: 'birthDate',
						type: 'string',
						default: '',
						placeholder: 'YYYY-MM-DD',
					},
				],
			},
			{
				displayName: 'Idempotency Key',
				name: 'idempotencyKey',
				type: 'string',
				default: '',
				description:
					'Leave empty for a new paid run. To repeat an item that ended without a result, enter the Idempotency Key from its error and keep the other fields the same: a check that was already paid for is not charged again. A key belongs to one item: with several items, run only that item. A key works for 90 days, or until you delete the transaction.',
			},
		],
	};

	methods = {
		loadOptions: {
			/** The countries whose company look-up Strale has on sale now. */
			async loadCountries(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const onSale = await Promise.all(
					countries.map(async ({ value }) => await isOnSale(this, companyRoutes[String(value)].slug)),
				);
				return countries.filter((_, index) => onSale[index]);
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			let item: PaidItem | undefined;
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const paid = await PaidItem.start(
					this,
					i,
					String(this.getNodeParameter('idempotencyKey', i, '') ?? ''),
				);
				item = paid;
				const execute: Execute = async (slug, inputs, seconds) =>
					await paid.check(slug, inputs as IDataObject, seconds);

				let json: IDataObject;
				if (resource === 'company' && operation === 'lookUp') {
					const country = this.getNodeParameter('country', i) as string;
					const lookUpBy = this.getNodeParameter('lookUpBy', i) as string;
					if (lookUpBy === 'companyName' && !companyRoutes[country]?.names) {
						throw new NodeOperationError(
							this.getNode(),
							'Swedish lookup requires a registration number.',
							{ itemIndex: i },
						);
					}
					json = await lookUpCompany(
						lookUpBy === 'companyName'
							? { country, companyName: this.getNodeParameter('companyName', i) as string }
							: {
									country,
									registrationNumber: this.getNodeParameter('registrationNumber', i) as string,
								},
						execute,
					);
				} else if (resource === 'vatNumber' && operation === 'check') {
					json = await checkVatNumber(
						{ vatNumber: this.getNodeParameter('vatNumber', i) as string },
						execute,
					);
				} else if (resource === 'iban' && operation === 'check') {
					json = await checkIban({ iban: this.getNodeParameter('iban', i) as string }, execute);
				} else if (resource === 'website' && operation === 'checkUptime') {
					json = await checkUptime(
						{ website: this.getNodeParameter('website', i) as string },
						execute,
					);
				} else if (resource === 'website' && operation === 'checkCertificate') {
					json = await checkCertificate(
						{ website: this.getNodeParameter('website', i) as string },
						execute,
					);
				} else if (resource === 'website' && operation === 'testSpeed') {
					json = await testSpeed(
						{
							website: this.getNodeParameter('website', i) as string,
							device: this.getNodeParameter('device', i) as string,
						},
						execute,
					);
				} else if (resource === 'webPage' && operation === 'read') {
					json = await readPage(
						{ address: this.getNodeParameter('address', i) as string },
						execute,
					);
				} else if (resource === 'person' && operation === 'screenName') {
					const extra = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					json = await screenName(
						{
							name: this.getNodeParameter('name', i) as string,
							country: (extra.country as string | undefined) || undefined,
							birthDate: (extra.birthDate as string | undefined) || undefined,
						},
						execute,
					);
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`The operation "${operation}" is not supported for "${resource}".`,
						{ itemIndex: i },
					);
				}

				returnData.push({ json, pairedItem: { item: i } });
			} catch (error) {
				// The errors of PaidItem already say what was charged.
				const wrapped =
					error instanceof JobInputError
						? new NodeOperationError(this.getNode(), error.message, { itemIndex: i })
						: error;
				if (this.continueOnFail()) {
					returnData.push({
						json: {
							error: (wrapped as Error).message,
							description: (wrapped as { description?: string | null }).description ?? null,
							transaction_ids: item?.transactions ?? [],
							idempotency_key: item?.keyToRepeat ?? null,
						},
						pairedItem: { item: i },
					});
					continue;
				}
				throw wrapped;
			}
		}

		return [returnData];
	}
}
