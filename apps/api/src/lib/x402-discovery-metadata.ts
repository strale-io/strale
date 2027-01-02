import { readFileSync, readdirSync } from "node:fs";
import { isIP } from "node:net";
import yaml from "js-yaml";
import { Ajv, type ValidateFunction } from "ajv";
import addFormats from "ajv-formats";
import { VOCABULARY } from "./x402-listing-words.js";

export interface DiscoveryManifest {
  slug: string;
  name: string;
  description: string;
  category?: string;
  processes_personal_data?: boolean;
  input_schema?: Record<string, unknown>;
  output_schema?: Record<string, unknown>;
  test_fixtures?: { health_check_input?: unknown };
}
export interface DiscoveryMetadata {
  name: string;
  description: string;
  tags: string[];
  inputExample?: unknown;
  outputExample?: unknown;
  inputOmission?: string;
  outputOmission?: string;
}

function newAjv(): Ajv {
  const instance = new Ajv({ strict: false, allErrors: true, validateFormats: true });
  addFormats(instance);
  return instance;
}
// Ajv keeps every function it has compiled for the life of the instance, and
// removeSchema does not free it. The x402 catalogue refresh and every 402 hand
// us new objects for the same schemas, so compiled validators are cached by
// content, failed compiles included. A full cache starts a new instance, which
// releases the old code.
let ajv = newAjv();
const validators = new Map<string, ValidateFunction | string>();
const MAX_VALIDATORS = 2048;
function unsupportedFormat(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const node = value as Record<string, unknown>;
  if (typeof node.format === "string" && !(node.format in ajv.formats)) return `unsupported schema format: ${node.format}`;
  const children: unknown[] = [];
  for (const key of ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"]) {
    if (node[key] && typeof node[key] === "object") children.push(...Object.values(node[key]));
  }
  for (const key of ["allOf", "anyOf", "oneOf", "prefixItems"]) {
    if (Array.isArray(node[key])) children.push(...node[key]);
  }
  for (const key of ["items", "contains", "additionalProperties", "propertyNames", "not", "if", "then", "else", "unevaluatedItems", "unevaluatedProperties", "additionalItems", "contentSchema"]) {
    if (Array.isArray(node[key])) children.push(...node[key]);
    else if (node[key] && typeof node[key] === "object") children.push(node[key]);
  }
  return children.map(unsupportedFormat).find(Boolean);
}
// Unknown formats fail closed rather than silently publishing an unchecked example.
export function exampleFailure(schema: Record<string, unknown> | undefined, value: unknown): string | undefined {
  if (value === undefined) return "missing example";
  if (!schema) return "missing schema";
  try {
    const unsupported = unsupportedFormat(schema);
    if (unsupported) return unsupported;
    const key = JSON.stringify(schema);
    let validate = validators.get(key);
    if (validate === undefined) {
      if (validators.size >= MAX_VALIDATORS) {
        validators.clear();
        ajv = newAjv();
      }
      try {
        validate = ajv.compile(schema);
        // Two different schemas may declare the same $id.
        ajv.removeSchema(schema);
      } catch (error) {
        validate = unavailable(error);
        // Ajv keeps what it read of a failed schema, its $id included.
        ajv = newAjv();
      }
      validators.set(key, validate);
    }
    if (typeof validate === "string") return validate;
    return validate(value) ? undefined : ajv.errorsText(validate.errors, { separator: "; " });
  } catch (error) {
    return unavailable(error);
  }
}
function unavailable(error: unknown): string {
  return `schema validation unavailable: ${error instanceof Error ? error.message : String(error)}`;
}

/** Pure, conservative public-example screen. Public company/VAT IDs are allowed;
 * ambiguous digit strings and free text resembling personal data are withheld.
 * Never consult known_answer: it can intentionally contain invalid input.
 */
export function inputPrivacyFailure(manifest: Pick<DiscoveryManifest, "slug" | "name" | "processes_personal_data" | "category">, value: unknown, kind: "input" | "output" = "input"): string | undefined {
  if (["compliance", "screening"].includes(manifest.category ?? "")) return "compliance or screening category";
  if (manifest.processes_personal_data) return "processes_personal_data";
  // A screenshot is not a screening.
  if (/(screen(?!shot)|\bpep\b|sanction|adverse.media|person|officer|director|beneficial.ownership|email.finder)/i.test(`${manifest.slug} ${manifest.name}`)) return "person lookup or screening tool";
  const walk = (item: unknown, key = ""): string | undefined => {
    const field = key.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z0-9]+/g, "_");
    if (/(^|_)(name|full_name|first_name|last_name|persons?|directors?|officers?|surname|given_name|family_name|dob|birth|birthday|birthdate|address|street|phone|mobile|iban|card|authors?|owners?|applicants?|holders?|signers?|registrants?|contacts?|ceo|founders?|inventors?)(_|$)/.test(field)) return "personal data field";
    if (Array.isArray(item)) return item.map(v => walk(v, key)).find(Boolean);
    if (item && typeof item === "object") return Object.entries(item).map(([k, v]) => walk(v, k)).find(Boolean);
    if (typeof item !== "string" && typeof item !== "number") return undefined;
    let text = String(item);
    try {
      // URLs and stringified payloads are still public values, not a bypass.
      for (let pass = 0; pass < 2 && /%[0-9a-f]{2}/i.test(text); pass++) text = decodeURIComponent(text);
    } catch { return "ambiguous encoded text"; }
    if (/^\s*[\[{]/.test(text)) {
      try { return walk(JSON.parse(text)); }
      catch { return "uninspectable structured text"; }
    }
    // A placeholder is the whole value ("test", "value") or the whole text of a
    // markup element (<item>test</item>). Never a substring: example.com is the
    // reserved documentation domain and the safest example there is.
    if (typeof item === "string" && (/^\s*(?:test|string|example|foo|xxx|value|placeholder)\s*$/i.test(text)
      || />\s*(?:test|string|example|foo|xxx|value|placeholder)\s*</i.test(text))) return "placeholder example";
    if (/["'](?:name|full[_ -]?name|first[_ -]?name|last[_ -]?name|person|director|officer)["']\s*:/i.test(text)) return "embedded personal data field";
    const atDomains = [...text.matchAll(/@([a-z0-9.-]+)/gi)];
    if ((text.match(/@/g) ?? []).length !== atDomains.length || atDomains.some(match => !/^example\.(com|org|net)$/i.test(match[1].replace(/\.$/, "")))) return "email address";
    if (/\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]){11,30}\b/i.test(text)) return "IBAN";
    const ips = text.match(/(?:\d{1,3}\.){3}\d{1,3}|[\da-f]*:[\da-f:]+(?:%\w+)?/gi) ?? [];
    const documentationIP = (ip: string) => /^(192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|2001:0?db8:)/i.test(ip);
    if (ips.some(ip => isIP(ip) && !documentationIP(ip))) return "IP address";
    const withoutDocumentationIPs = ips.filter(ip => isIP(ip) && documentationIP(ip)).reduce((result, ip) => result.replace(ip, ""), text);
    const businessId = /^(company_?(id|number|registration_number)|registration_number|org_?number|orgnr|vat(_?(id|number))?|ico|cvr|siren|siret|corporate_number)$/i.test(field);
    if (/\b\d(?:[ -]?\d){12,18}\b/.test(text) && !(field === "corporate_number" && /^\d{13}$/.test(text))) return "card-shaped number";
    if (!businessId && /(?:\+\d[\d ().-]{6,}\d|\b\d(?:[ ().-]?\d){6,18}\b)/.test(withoutDocumentationIPs)) return "phone or card number";
    if (/\b\d{1,5}[a-z]?\s+(?:[\p{L}]+\s+){0,4}(?:street|st|road|rd|avenue|ave|lane|ln|drive|boulevard|way)\b/iu.test(text) || /\b(?:street|road|avenue|[\p{L}]*(?:gatan|vägen|vagen|straße|strasse|vej|gata))\s+\d+/iu.test(text)) return "street address";
    if (/\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b|\b\d{1,2}[-/]\d{1,2}[-/]\d{4}\b/.test(text)) return "possible date of birth";
    if (/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?[,]?\s+\d{4}\b|\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{4}\b/i.test(text)) return "possible date of birth";
    // Name-shaped free text, including nested text/prompt fields, is ambiguous.
    // Inputs only. Any two words match, so on outputs this withheld the example
    // of nearly every text tool ("Moved Permanently", a summary sentence) while
    // finding no personal name (checked 2026-10-29 across the 66 live tools it
    // alone withheld). An output reaching this line already passed the tool
    // gates above (no personal data, no screening, no person lookup) and every
    // field, email, phone, IBAN, IP, address and date check; the field list
    // names the person-holding keys (author, owner, applicant, ...) that this
    // heuristic used to backstop. The same example is public at
    // GET /v1/capabilities/:slug.
    if (kind === "input" && /\b[\p{L}][\p{L}’'-]+\s+[\p{L}][\p{L}’'-]+\b/u.test(text.replace(/[^\s@]+@[^\s@]+/g, ""))) return "possible personal name";
    return undefined;
  };
  return walk(value);
}

/**
 * The x402 SDK's rule for `resource.tags` (@x402/core 2.11 onward,
 * ResourceInfoSchema): at most 5 tags, each 1 to 32 printable ASCII characters.
 * A client echoes the resource block in its payment, and verifyX402Payment
 * parses that payload with the same schema, so a tag outside the rule makes the
 * tool impossible to pay (the payment is refused as an invalid payload).
 */
export const MAX_DISCOVERY_TAGS = 5;
export const MAX_DISCOVERY_TAG_LENGTH = 32;
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

export function discoveryTags(slug: string, category?: string): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...(category ? [category] : []), ...(VOCABULARY[slug] ?? [])]) {
    const tag = raw.trim();
    // Drop, never truncate: a cut-off tag would be a word nobody searches for.
    if (!tag || tag.length > MAX_DISCOVERY_TAG_LENGTH || !PRINTABLE_ASCII.test(tag)) continue;
    if (seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    tags.push(tag);
  }
  return tags.slice(0, MAX_DISCOVERY_TAGS);
}

/** Whole examples only: measure UTF-8 JSON bytes before validation/publication. */
export function publicExampleFailure(manifest: DiscoveryManifest, schema: Record<string, unknown> | undefined, value: unknown, kind: "input" | "output" = "input"): string | undefined {
  if (value !== undefined && Buffer.byteLength(JSON.stringify(value), "utf8") > 1024) return "example exceeds 1024 bytes";
  return inputPrivacyFailure(manifest, value, kind) ?? exampleFailure(schema, value);
}

/**
 * Input examples that are public by construction, named one by one, for tools
 * the tool-level screen withholds by class (compliance category,
 * `processes_personal_data`) and whose field names (`name`, `entity_name`) the
 * field screen reads as personal data, or whose public value the value screen
 * misreads (a CVE id read as a phone number, a wallet address field read as a
 * street address, a short instruction read as a personal name).
 *
 * Why this exists: with no published example, agents invent one. The refusals
 * in `transaction-failure-taxonomy.test.ts` ('Invalid label "example_name"',
 * 'Invalid ABN format: "example_abn"') are paid calls built from such a guess,
 * and probe402 reported the same for these tools (OUTBOX row
 * `probe402-refusals`).
 *
 * The exception is deliberately narrow and is not a way around the screen:
 *  - it applies to one input example, never to an output example;
 *  - the manifest's `health_check_input` must equal the value below exactly,
 *    so the manifest stays the single source and an edit there withholds the
 *    example again until this list is reviewed;
 *  - the size limit, the placeholder check and the input-schema check still run;
 *  - every value is a public identifier (a well-known ENS name, a listed
 *    company) with no private individual in it. Adding a row needs a reason.
 */
export const REVIEWED_PUBLIC_INPUT_EXAMPLES: Readonly<Record<string, { value: unknown; reason: string }>> = {
  "aml-risk-score": {
    value: { entity_name: "Nordvik Handel AB (fictional)", entity_type: "company", country_code: "SE" },
    reason: "A fictional company name, no flags set. The tool scores the inputs it is given and looks nothing up, so the name is never matched to a person.",
  },
  "ens-resolve": {
    value: { name: "vitalik.eth" },
    reason: "A well-known public ENS name, already quoted in the input schema description. ENS records are public on-chain.",
  },
  // The three rows below were added on 2026-12-22 so CDP Bazaar can index the
  // POST tools: a POST challenge with required inputs and no example sends
  // `extensions: {}`. Each tool passes the tool-class screen (no personal
  // data, not compliance or screening); only the value screen withheld it.
  "cve-details": {
    value: { cve_id: "CVE-2021-44228" },
    reason: "A public vulnerability id (Log4Shell), already quoted in the input schema description. The value screen read its digits as a phone number.",
  },
  "eth-address-validate": {
    value: { address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045" },
    reason: "The public address vitalik.eth resolves to (the ens-resolve row above), already quoted in this tool's input schema description and common in Ethereum documentation; it names no one. The field screen read the field name `address` as a street address; the tool only checks the format and checksum.",
  },
  "prompt-optimize": {
    value: { current_prompt: "Summarize this article in three bullet points." },
    reason: "A generic instruction with no person, place or contact in it. The value screen reads any two words as a possible personal name.",
  },
  // The company-news and pypi-package-info rows were added on 2026-12-31, when
  // these tools were labelled as handling personal data (startup block 0210). The label is about what the
  // answers can contain; these inputs name no one.
  "company-news": {
    value: { company_name: "Apple Inc" },
    reason: "A listed company, not a person. The label is there because news headlines can name people.",
  },
  "company-open-jobs": {
    value: { company: "https://boards.greenhouse.io/figma" },
    reason: "The public job board of a company, not a person. The label is there because someone can type a person's name into a job title.",
  },
  "pypi-package-info": {
    value: { package: "requests" },
    reason: "The name of a public software package. The label is there because the answer can carry its author's name and email.",
  },
  "hong-kong-company-data": {
    value: { business_registration_number: "21318567" },
    reason: "The public business registration number of CLP Holdings Limited, a company listed in Hong Kong. It names no private person.",
  },
  "fda-safety-search": {
    value: { query: "aspirin", domain: "drug", limit: 1 },
    reason: "The name of a common medicine. The tool is labelled for personal data because a few recalling firms are named after a person; the sample names no firm and no person.",
  },
  "us-drug-label-lookup": {
    value: { ndc: "0003-0894", limit: 1 },
    reason: "A public product code (Eliquis), already quoted in the input schema description. The tool is labelled for personal data because a few manufacturers are named after a person; the code names no one.",
  },
  // The rows below were added on 2027-01-01: these are tools for jobs that
  // buyers search for by name, and a listing without a sample request is not
  // found. Each input was read by itself; the answers stay withheld where the
  // tool's label or the screen says so.
  "google-search": {
    value: { query: "best project management software", country: "US", num_results: 10 },
    reason: "A question about products. It names no one.",
  },
  "search-and-read": {
    value: { query: "IANA example domains RFC 2606", pages: 1 },
    reason: "A public internet standard. The label is there because web pages can name people.",
  },
  "serp-related-questions": {
    value: { query: "what is an api" },
    reason: "A question about a technical term. The value screen reads any two words as a possible personal name.",
  },
  "forex-history": {
    value: { from: "USD", to: "EUR", start_date: "2025-01-15" },
    reason: "Two currencies and a past date. The value screen read the date as a phone number.",
  },
  "email-validate": {
    value: { email: "test@example.com" },
    reason: "An address at example.com, the domain reserved for documentation, where no one has a mailbox.",
  },
  "email-deliverability-check": {
    value: { domain: "example.com" },
    reason: "The domain reserved for documentation. It belongs to no person.",
  },
  "whois-lookup": {
    value: { domain: "example.com" },
    reason: "The domain reserved for documentation. The label is there because some records name a domain's owner.",
  },
  "iban-validate": {
    value: { iban: "DE89370400440532013000" },
    reason: "The sample German IBAN printed in banking documentation. It is no one's account.",
  },
  "uk-company-data": {
    value: { company_number: "00445790" },
    reason: "The public registration number of Tesco PLC, a listed company.",
  },
  "us-company-data": {
    value: { company: "320193" },
    reason: "The public SEC number of Apple Inc., a listed company.",
  },
  "local-business-search": {
    value: { business_type: "dentist", location: "Gothenburg, Sweden" },
    reason: "A kind of business and a city, both already quoted in the input schema description. The tool is labelled for personal data because some businesses are one person; the sample names no firm and no person.",
  },
};

const PLACEHOLDER_VALUE = /^\s*(?:test|string|example|foo|xxx|value|placeholder)\s*$/i;
function hasPlaceholderValue(value: unknown): boolean {
  if (typeof value === "string") return PLACEHOLDER_VALUE.test(value);
  if (Array.isArray(value)) return value.some(hasPlaceholderValue);
  if (value && typeof value === "object") return Object.values(value).some(hasPlaceholderValue);
  return false;
}

function inputExampleFailure(manifest: DiscoveryManifest, input: unknown): string | undefined {
  const reviewed = REVIEWED_PUBLIC_INPUT_EXAMPLES[manifest.slug];
  if (!reviewed || JSON.stringify(reviewed.value) !== JSON.stringify(input)) return publicExampleFailure(manifest, manifest.input_schema, input);
  // Reviewed row: the personal-data screen is replaced by the review above; the rest still runs.
  if (Buffer.byteLength(JSON.stringify(input), "utf8") > 1024) return "example exceeds 1024 bytes";
  if (hasPlaceholderValue(input)) return "placeholder example";
  return exampleFailure(manifest.input_schema, input);
}

export function metadataFromManifest(manifest: DiscoveryManifest): DiscoveryMetadata {
  const input = manifest.test_fixtures?.health_check_input;
  const output = manifest.output_schema?.example;
  const inputOmission = inputExampleFailure(manifest, input);
  const outputOmission = publicExampleFailure(manifest, manifest.output_schema, output, "output");
  return {
    name: manifest.name, description: manifest.description,
    tags: discoveryTags(manifest.slug, manifest.category),
    ...(inputOmission ? { inputOmission } : { inputExample: input }),
    ...(outputOmission ? { outputOmission } : { outputExample: output }),
  };
}

/**
 * The screened input example published for a tool, if it also validates against
 * the schema the route runs with (DB and manifests can drift). One reader for
 * the 402 challenge and the 400 envelope, so the two cannot disagree.
 */
export function publishedInputExample(identity: { kind: "capability" | "solution"; slug: string } | undefined, schema: Record<string, unknown> | null | undefined): unknown {
  const example = identity ? getDiscoveryMetadata(identity.kind, identity.slug)?.inputExample : undefined;
  return example !== undefined && !exampleFailure(schema ?? undefined, example) ? example : undefined;
}

/** Strip annotations that can otherwise leak withheld examples via nested schemas. */
export function discoverySchema(value: unknown): any {
  if (Array.isArray(value)) return value.map(discoverySchema);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !["example", "examples", "default"].includes(key)).map(([key, item]) => [key,
    ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"].includes(key) && item && typeof item === "object"
      ? Object.fromEntries(Object.entries(item).map(([field, schema]) => [field, discoverySchema(schema)]))
      : ["enum", "const"].includes(key) ? item : discoverySchema(item),
  ]));
}

/** A solution as the x402 rail loads it from the `solutions` table. */
export interface DiscoverySolution {
  slug: string;
  name: string;
  description: string;
  category?: string | null;
  inputSchema?: Record<string, unknown> | null;
  exampleInput?: unknown;
}
/**
 * One step of a solution, read from the step's `capabilities` row. A step
 * whose row was not found arrives with `processesPersonalData: null`.
 */
export interface DiscoverySolutionComponent {
  slug: string;
  name: string | null;
  category: string | null;
  processesPersonalData: boolean | null;
}

const SOLUTION_DESCRIPTION_MAX = 256;

/**
 * Discovery metadata for a solution (Google x402-conformance report, finding
 * 2): `getDiscoveryMetadata` read manifests only, so every solution's POST
 * challenge had no example and sent `extensions: {}`, which Bazaar cannot
 * index.
 *
 * The example is the solution's own `example_input`, which GET /v1/solutions
 * already publishes. It passes the same screen a capability's example does,
 * and is never laxer than it, because a bundle runs every component on the
 * buyer's input:
 *  - every component passes the tool-class screen (not compliance or
 *    screening, not `processes_personal_data`, not a person lookup); a
 *    component that could not be read withholds the example;
 *  - the solution's own category reads as compliance when it names
 *    compliance or screening (solution categories are spelled
 *    `compliance-verification`, which the capability list would not match);
 *  - then the field, value, size and input-schema checks of
 *    `publicExampleFailure`.
 * Solutions have no output schema, so no output example is published.
 */
export function metadataFromSolution(
  solution: DiscoverySolution,
  components: readonly DiscoverySolutionComponent[] | undefined,
): DiscoveryMetadata {
  const category = solution.category ?? undefined;
  const screenCategory = category && /compliance|screening/i.test(category) ? "compliance" : category;
  const self: DiscoveryManifest = {
    slug: solution.slug, name: solution.name, description: solution.description,
    category: screenCategory, processes_personal_data: false,
    input_schema: solution.inputSchema ?? undefined,
  };
  let inputOmission: string | undefined;
  if (!components || components.length === 0) inputOmission = "solution components unknown";
  for (const component of components ?? []) {
    if (inputOmission) break;
    if (component.processesPersonalData == null || component.name == null) {
      inputOmission = `component ${component.slug}: not found`;
      break;
    }
    const reason = inputPrivacyFailure({
      slug: component.slug, name: component.name,
      category: component.category ?? undefined, processes_personal_data: component.processesPersonalData,
    }, undefined);
    if (reason) inputOmission = `component ${component.slug}: ${reason}`;
  }
  inputOmission ??= publicExampleFailure(self, self.input_schema, solution.exampleInput);
  const description = solution.description.length > SOLUTION_DESCRIPTION_MAX
    ? `${solution.description.slice(0, SOLUTION_DESCRIPTION_MAX - 1).trimEnd()}…`
    : solution.description;
  return {
    name: solution.name, description,
    tags: discoveryTags(solution.slug, category),
    ...(inputOmission ? { inputOmission } : { inputExample: solution.exampleInput }),
    outputOmission: "solutions publish no output schema",
  };
}

export function metadataKey(kind: "capability" | "solution", slug: string): string { return `${kind}:${slug}`; }
// Solutions live in the database, not in manifests: the x402 catalogue
// refresh (routes/x402-gateway-v2.ts ensureCache) replaces this map on every
// refresh, so the 402 challenge and the 400 envelope read one answer.
let solutionMetadata = new Map<string, DiscoveryMetadata>();
export function setSolutionDiscoveryMetadata(entries: Map<string, DiscoveryMetadata>): void {
  solutionMetadata = entries;
}
let manifestMetadata: Map<string, DiscoveryMetadata> | undefined;
export function getDiscoveryMetadata(kind: "capability" | "solution", slug: string): DiscoveryMetadata | undefined {
  if (kind === "solution") return solutionMetadata.get(slug);
  if (!manifestMetadata) {
    // Same relative layout in src/ and dist/; Dockerfile COPY manifests/ makes
    // this available in production, as for capabilities/auto-register.ts.
    const directory = new URL("../../../../manifests/", import.meta.url);
    manifestMetadata = new Map(readdirSync(directory).filter(file => file.endsWith(".yaml")).map(file => {
      const manifest = yaml.load(readFileSync(new URL(file, directory), "utf8")) as DiscoveryManifest;
      return [metadataKey("capability", manifest.slug), metadataFromManifest(manifest)];
    }));
  }
  return manifestMetadata.get(metadataKey(kind, slug));
}
