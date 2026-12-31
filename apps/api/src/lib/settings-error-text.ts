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

const NAMES_A_SETTING = new RegExp(`\\b(?:${TOOL_SETTINGS.join("|")})\\b`);
/** "OpenRegister rejected the API key (HTTP 401)." is about our key, and a caller reads it as theirs. */
const REJECTED_OUR_KEY = /rejected the (?:api )?(?:key|token)\b/i;
/**
 * Quoted text is the caller's. People paste workflow files and `.env` listings
 * with these very names in them, and "duplicated mapping key "SERPER_API_KEY""
 * is a fault in their file. No text about our own settings quotes the name.
 */
const QUOTED = /"[^"]*(?:"|$)|(?<!\w)'[^']*'|`[^`]*`/g;

const NOT_AVAILABLE = "This tool isn't available right now";
/** Where the reader may not be the caller, or the call as a whole may have been charged: a step of a bundle, a test result. */
export const SETTING_FAILURE_TEXT = `${NOT_AVAILABLE}. This isn't caused by your input.`;
/** The failed call itself, answered to the caller who made it. */
export const SETTING_FAILURE_TEXT_NOT_CHARGED = `${NOT_AVAILABLE}. This isn't caused by your input, and you were not charged.`;

/** True for the raw text of a failure that one of our own settings caused. */
export function namesOurSetting(text: string): boolean {
  const ours = text.replace(QUOTED, " ");
  return NAMES_A_SETTING.test(ours) || REJECTED_OUR_KEY.test(ours);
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

/**
 * A stored bundle answer as it may be shown again. Runs from before the text was
 * replaced on the way in hold it in `errors` and in a failed step's `error`.
 * Only those two places are read: a tool's own answer is never touched.
 */
export function storedBundleOutput(output: unknown): unknown {
  if (!output || typeof output !== "object" || Array.isArray(output)) return output;
  const bundle = output as Record<string, unknown>;
  const steps = (s: Record<string, unknown>) => Object.fromEntries(Object.entries(s).map(([slug, step]) => {
    const error = (step as { error?: unknown } | null)?.error;
    return [slug, typeof error === "string" && namesOurSetting(error) ? { ...(step as object), error: SETTING_FAILURE_TEXT } : step];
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
