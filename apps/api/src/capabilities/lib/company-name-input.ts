import { inputRefusal } from "../../lib/capability-refusal.js";
import { canBeName, nameHeldIn, type NameRules } from "../../lib/exact-company-name.js";
import { isPlaceholder } from "../../lib/name-in-number-field.js";
import { extractCompanyName } from "./browserless-extract.js";

/** The value of a name field. "N/A" and the like are refused: a register can hold a company that is called so. */
export function plainCompanyName(name: string): string {
  const text = name.trim();
  if (!isPlaceholder(text)) return text;
  throw inputRefusal(
    `'company_name' must be a company name, and it was sent as "${text}". ` +
      "For a company that is really called that, send its full registered name, legal form included.",
    "company_name", "Send 'company_name' as the full registered name, legal form included.",
  );
}

/** The company name in free text, which a model picks out. Only a name that the text really holds is looked up. */
export async function companyNameInText(text: string, country: string, rules: NameRules): Promise<string> {
  if (canBeName(text, rules)) {
    const picked = await extractCompanyName(text, country);
    const name = canBeName(picked, rules) ? nameHeldIn(picked, text, rules) : null;
    if (name) return name;
  }
  throw inputRefusal(
    `Could not identify a specific ${country} company name in the text. Send 'company_name' as the full registered name.`,
    "company_name", "Send 'company_name' as the full registered name, legal form included.",
  );
}
