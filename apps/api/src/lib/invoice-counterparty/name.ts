import { decodeXmlText } from "../xml-text.js";

const LEGAL_FORM_SUFFIX = /(?:^|\s)(ab|gmbh|ltd|limited|sa|s a|bv|b v|oy|oyj|a s|as|aps|a p s|plc|inc|llc|ag|nv|sarl|sas)$/;

function foldCompanyName(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/ß/g, "ss").replace(/ø/g, "o").replace(/ł/g, "l")
    .replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();
}

/** Deterministic string equivalence only; never resolves an entity. */
export function normaliseCompanyName(name: string): string {
  let value = foldCompanyName(name);
  // Only strip trailing legal forms, including dotted or slashed variants.
  for (;;) {
    const next = value.replace(LEGAL_FORM_SUFFIX, "").trim();
    if (next === value) return value;
    value = next;
  }
}

export function compareCompanyNames(invoice: string, registered: string): "exact" | "equivalent" | "different" {
  if (invoice === registered) return "exact";
  const a = normaliseCompanyName(invoice);
  return a !== "" && a === normaliseCompanyName(registered) ? "equivalent" : "different";
}

/** A source's text can contain line breaks and invisible direction marks. */
export function tidySourceName(value: string): string {
  return value.replace(/\s+/gu, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
}

/** The same for a registry or screening source, which can pass on XML escapes. vat-validate has read its own. */
export function sanitiseSourceName(value: string): string {
  return tidySourceName(decodeXmlText(value));
}

/** Recognise trailing forms independently of the equivalence comparison. */
function legalForm(name: string): string | undefined {
  const form = foldCompanyName(name).match(LEGAL_FORM_SUFFIX)?.[1];
  return form === "limited" ? "ltd" : form?.replace(/ /g, "");
}

export function legalFormDiffers(a: string, b: string): boolean {
  const first = legalForm(a), second = legalForm(b);
  return first !== undefined && second !== undefined && first !== second;
}
