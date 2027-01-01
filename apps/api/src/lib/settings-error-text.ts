/**
 * What a customer reads when a tool failed because of one of our own settings.
 *
 * Executors throw texts such as "X_API_KEY is required. Sign up at …". Those
 * name how Strale is set up, and tell a caller to do something only we can do.
 * The raw text stays what it is where we read it: the log, the failed row, the
 * test results, and every check that looks for a setting name in them. It is
 * replaced where a text leaves for a customer.
 *
 * No imports here on purpose: the failure classifiers read this file too, so
 * that a stored copy of the customer's sentence still counts as our failure.
 */

/** Every setting that decides whether a tool works. settings-error-text.test.ts fails when a tool reads one that is missing. */
export const TOOL_SETTINGS = [
  "ABN_LOOKUP_GUID", "ALCHEMY_API_KEY", "ANTHROPIC_API_KEY", "AVIATIONSTACK_API_KEY", "BAG_API_KEY",
  "BOLAGSVERKET_CLIENT_ID", "BOLAGSVERKET_CLIENT_SECRET", "BROWSERLESS_API_KEY", "BROWSERLESS_URL", "CBEAPI_KEY",
  "COBALT_API_KEY", "COMPANIES_HOUSE_API_KEY", "COURTLISTENER_API_TOKEN", "DILISENSE_API_KEY",
  "EINSEARCH_API_KEY", "EP_ONLINE_API_KEY", "ERC8004_REGISTRY_ARB", "ERC8004_REGISTRY_BASE", "ERC8004_REGISTRY_ETH",
  "ESORTCODE_API_KEY", "ETHERSCAN_API_KEY", "ETHERSCAN_COMMERCIAL_PLAN",
  "FRANCE_TRAVAIL_CLIENT_ID", "FRANCE_TRAVAIL_CLIENT_SECRET", "GEMI_API_KEY", "GEOAPIFY_API_KEY",
  "HMRC_CLIENT_ID", "HMRC_CLIENT_SECRET", "HMRC_REQUESTER_VRN", "HMRC_SANDBOX_CLIENT_ID", "HMRC_SANDBOX_CLIENT_SECRET",
  "HMRC_USE_SANDBOX", "JUSTIZONLINE_API_KEY", "NTA_HOUJIN_APP_ID", "OPENAPI_COM_API_TOKEN_PROD", "OPENAPI_COM_EMAIL", "OPENAPI_ENABLED",
  "OPENREGISTER_API_KEY", "REKT_API_TOKEN", "SDDA_API_CLIENT_ID", "SDDA_API_CLIENT_SECRET", "SEC_API_IO_TOKEN",
  "SERPER_API_KEY", "SUDREG_CLIENT_ID", "SUDREG_CLIENT_SECRET", "TENDERLY_ACCESS_KEY", "TENDERLY_ACCOUNT",
  "TENDERLY_PROJECT", "USAJOBS_API_KEY", "USAJOBS_USER_AGENT", "ZEFIX_PASSWORD", "ZEFIX_USERNAME",
] as const;

/** "OpenRegister rejected the API key (HTTP 401)." is about our key too, and a caller reads it as theirs. */
const ABOUT_A_SETTING = `\\b(?:${TOOL_SETTINGS.join("|")}|[Rr]ejected the (?:(?:API|api) )?(?:key|token))\\b`;
const NAMES_A_SETTING = new RegExp(ABOUT_A_SETTING);
/**
 * Quoted text is the caller's. People paste workflow files and `.env` listings
 * with these very names in them, and "duplicated mapping key "SERPER_API_KEY""
 * is a fault in their file. No text about our own settings quotes the name.
 * A quotation that never closes only counts when the text itself was cut off.
 */
const QUOTED = /"[^"]*"|(?<!\w)'[^']*'|`[^`]*`|“[^”]*(?:”|$)/g;
const CUT_QUOTATION = /"[^"]*$/;
/** How long a stored step error can get (`stepErrors` in solution-executor.ts), less one for a split character. */
const CUT_AT = 199;

const NOT_AVAILABLE = "This tool isn't available right now";
/** Where the reader may not be the caller, or the call as a whole may have been charged: a step of a bundle, a test result. */
export const SETTING_FAILURE_TEXT = `${NOT_AVAILABLE}. This isn't caused by your input.`;
/** The failed call itself, answered to the caller who made it. */
export const SETTING_FAILURE_TEXT_NOT_CHARGED = `${NOT_AVAILABLE}. This isn't caused by your input, and you were not charged.`;

/** Why an answer came from the second source. */
export const FIRST_SOURCE_NOT_AVAILABLE = "The source before this one wasn't available.";
/** The result of a check of one source, which is not a call. */
export const SOURCE_NOT_AVAILABLE = "This source isn't available right now.";

/** True for the raw text of a failure that one of our own settings caused. */
export function namesOurSetting(text: string): boolean {
  let ours = text.replace(QUOTED, " ");
  if (text.length >= CUT_AT || text.endsWith("...")) ours = ours.replace(CUT_QUOTATION, " ");
  return NAMES_A_SETTING.test(ours);
}

/**
 * The text with every such name that the caller sent themselves in “quotation
 * marks”. Many tools repeat a piece of the input in their error, not always
 * quoted. The marks stay in the text, so a stored copy is read right as well.
 * They are curly because the caller's own text can hold any straight ones.
 */
export function quoteCallerNames(text: string, input: unknown): string {
  if (!namesOurSetting(text)) return text;
  const sent = JSON.stringify(input) ?? "";
  return text.replace(new RegExp(ABOUT_A_SETTING, "g"), (name) => (sent.includes(name) ? `“${name}”` : name));
}

/** True for a stored copy of the sentence above. The raw reason is then in the log. */
export const isSettingFailureText = (text: string): boolean => text.includes(`${NOT_AVAILABLE}. This isn't caused by your input`);

/** The text as it may be shown: replaced whole when it names a setting, otherwise unchanged. */
export const withoutSettingNames = (text: string, instead: string = SETTING_FAILURE_TEXT): string =>
  namesOurSetting(text) ? instead : text;

/** A bundle's "slug: text" line, keeping the slug. */
export function stepLineWithoutSettingNames(line: string): string {
  const textStart = line.indexOf(": ") + 2;
  return textStart < 2 ? withoutSettingNames(line) : line.slice(0, textStart) + withoutSettingNames(line.slice(textStart));
}

/** "x gave no result (SERPER_API_KEY is required), so …" keeps everything around the cause (`evaluateGates`). */
const GATE_CAUSE = /^(.*? gave no result \()(.*)(\), so the remaining checks were not run\..*)$/s;

/** Why a bundle stopped, or was refunded, as it may be shown. */
export function reasonWithoutSettingNames(reason: string): string {
  const stopped = GATE_CAUSE.exec(reason);
  return stopped
    ? stopped[1]! + withoutSettingNames(stopped[2]!, SETTING_FAILURE_TEXT.slice(0, -1)) + stopped[3]!
    : withoutSettingNames(reason);
}

/** A stored provenance as it may be shown again: older rows say there which setting made us use the second source. */
export function storedProvenance(provenance: unknown): unknown {
  const reason = (provenance as { fallback_reason?: unknown } | null | undefined)?.fallback_reason;
  return typeof reason === "string" && namesOurSetting(reason)
    ? { ...(provenance as object), fallback_reason: FIRST_SOURCE_NOT_AVAILABLE }
    : provenance;
}

/**
 * A stored bundle answer as it may be shown again. Runs from before the text was
 * replaced on the way in hold it in `errors`, in a failed step's `error` and in
 * the `reason` of a step that did not run. Only those places are read: a tool's
 * own answer is never touched.
 */
export function storedBundleOutput(output: unknown): unknown {
  if (!output || typeof output !== "object" || Array.isArray(output)) return output;
  const bundle = output as Record<string, unknown>;
  const steps = (s: Record<string, unknown>) => Object.fromEntries(Object.entries(s).map(([slug, step]) => {
    const { error, reason, skipped, unavailable } = (step ?? {}) as Record<string, unknown>;
    return [slug, typeof error === "string" && namesOurSetting(error) ? { ...(step as object), error: SETTING_FAILURE_TEXT }
      : typeof reason === "string" && (skipped === true || unavailable === true) ? { ...(step as object), reason: reasonWithoutSettingNames(reason) }
      : step];
  }));
  if (!bundle.steps || typeof bundle.steps !== "object") return steps(bundle);
  return {
    ...bundle,
    steps: steps(bundle.steps as Record<string, unknown>),
    ...(Array.isArray(bundle.errors)
      ? { errors: bundle.errors.map((e) => (typeof e === "string" ? stepLineWithoutSettingNames(e) : e)) }
      : {}),
  };
}
