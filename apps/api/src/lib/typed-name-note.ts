import { COMPANY_RECORD_FIELD } from "../db/kyb-solution-builders.js";
import { sameName } from "./legal-forms.js";

/** The note's field in the company record that a bundle returns. */
export const NAME_MISMATCH_FIELD = "company_name_mismatch";

/** As long as a name that a register tool accepts (`refuseLongName`). */
const MAX_SHOWN = 300;

export interface NameMismatch {
  typed_name: string;
  register_name: string;
  note: string;
}

/**
 * For a bundle that asks for a company's name and its number: what to tell the
 * buyer when the register has another name for that number. The checks look for
 * the register's company, so a mistyped number would otherwise give a clean
 * answer about somebody else without a word.
 *
 * `sameName` decides, as it does for a register's search results. Case, spacing,
 * accents and punctuation do not count, nor does a legal form that is written
 * out or left out. Another legal form, "Holding" or "Group" does.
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
  if (sameName(typed, registered)) return null;
  const shown = typed.length > MAX_SHOWN ? `${typed.slice(0, MAX_SHOWN)}…` : typed;
  return {
    typed_name: shown,
    register_name: registered,
    note: `You sent the company name "${shown}". For the number you sent, the company register gave "${registered}". ` +
      `The checks that look for the company by name use "${registered}", not "${shown}". If that is not the company you meant, check the number.`,
  };
}
