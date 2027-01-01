// Which tools and bundled checks screen people or companies, or report a legal or regulatory status.
// Worked out from their own data, never from a list of slugs, so a new one is recognised the day it lands.

const CATEGORY = /complian|legal|kyb|kyc/i;
// "licence" alone is not here: in this catalogue it is the licence of a package, a paper or a dataset.
const WORDS = /\b(sanction\w*|PEPs?|politically exposed|AML|anti-money|KYB|KYC|due diligence|adverse media|insolven\w*|bankrupt\w*|beneficial owner\w*|significant control|disqualified|VASPs?|CASPs?|MiCA|GDPR|AI Act|data protection|privacy polic\w*|FDIC|510\(k\)|clearances?|operating authority|for hire|licensed|(?:banking|business|trading|operating) licen[cs]es?)(?!\w)/i;

export interface RegulatedFacts {
  name: string;
  description: string;
  category?: string | null;
  /** From the manifest: "screening_signal", "risk_synthesis" or "data_lookup". */
  gdpr_art_22_classification?: string | null;
}

/** Does this text speak of screening, ownership, insolvency, a regulation or permission to operate? */
export const regulatedWords = (text: string): boolean => WORDS.test(text);

export function isRegulated(x: RegulatedFacts): boolean {
  return CATEGORY.test(x.category ?? "") || ["screening_signal", "risk_synthesis"].includes(x.gdpr_art_22_classification ?? "") || regulatedWords(`${x.name} ${x.description}`);
}
