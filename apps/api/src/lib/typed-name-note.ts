import { COMPANY_RECORD_FIELD } from "../db/kyb-solution-builders.js";
import { literalMatches, readName } from "./legal-forms.js";
import { sliceStorable, toStorableJson } from "./storable-json.js";

/** The note's field in the company record that a bundle returns. */
export const NAME_MISMATCH_FIELD = "company_name_mismatch";

/** As long as a name that a register tool accepts (`refuseLongName`). */
const MAX_SHOWN = 300;

export interface NameMismatch {
  typed_name: string;
  register_name: string;
  note: string;
}

const numbers = (text: string) => (text.match(/\d+/g) ?? []).join();

/**
 * Stricter than `sameName`, which picks between search results and leaves out
 * "The", "Co", "Company" and "Corp": a note too many does no harm, a missing one
 * does. Case, spacing, accents, punctuation and "&" for "and" do not count, nor
 * does a legal form that is written out or left out. "Corp" may not be left out:
 * it is no legal form in the registers these bundles ask.
 */
function isSameName(typed: string, registered: string): boolean {
  const [a, b] = [readName(typed), readName(registered)];
  const [formA, formB] = [a.form?.short, b.form?.short];
  if (formA !== formB && ((formA && formB) || (formA ?? formB) === "Corp")) return false;
  return numbers(a.stem) === numbers(b.stem) && literalMatches(a.stem, [b.stem], (stem) => stem).length > 0;
}

/**
 * For a bundle that asks for a company's name and its number: what to tell the
 * buyer when the register has another name for that number. The checks look for
 * the register's company, so a mistyped number would otherwise give a clean
 * answer about somebody else without a word.
 *
 * Null when nothing was typed, when the register gave no name, and when the
 * checks do not all use the register's name, because the note says that they do.
 * Null too for a register that was asked with the typed name: what it found is
 * that name's company, and its tool compares the two itself.
 */
export function typedNameNote(run: {
  /** The bundle's steps in order. */
  steps: Array<{ capabilitySlug: string; inputMap: Record<string, string> }>;
  /** The register step, and what it answered. */
  step: number;
  answer: Record<string, unknown>;
  /** The caller's `company_name`. A number sent as JSON is shown as its digits. */
  typed: unknown;
}): NameMismatch | null {
  if (!Object.hasOwn(COMPANY_RECORD_FIELD, run.steps[run.step]!.capabilitySlug)) return null;
  const refs = run.steps.flatMap(({ inputMap }) => Object.values(inputMap));
  if (refs.includes("$input.company_name") || !refs.includes(`$steps[${run.step}].company_name`)) return null;
  const typed = typeof run.typed === "number" ? String(run.typed) : typeof run.typed === "string" ? run.typed.trim() : "";
  const registered = typeof run.answer.company_name === "string" ? run.answer.company_name.trim() : "";
  if (!typed || !registered) return null;
  if (isSameName(typed, registered)) return null;
  // Added after the tool's own output was cleaned, so it has to be storable by itself.
  const storable = toStorableJson(typed).value;
  const shown = storable.length > MAX_SHOWN ? `${sliceStorable(storable, MAX_SHOWN)}…` : storable;
  return {
    typed_name: shown,
    register_name: registered,
    note: `You sent the company name "${shown}". For the number you sent, the company register gave "${registered}". ` +
      `The checks that look for the company by name use "${registered}", not "${shown}". If that is not the company you meant, check the number.`,
  };
}
