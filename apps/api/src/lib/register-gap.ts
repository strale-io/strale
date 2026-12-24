import { COMPANY_RECORD_FIELD } from "../db/kyb-solution-builders.js";

/** The same words as in the officer screen of a bundle whose people come from a register. */
export const NO_PEOPLE = "The register gave no names of the people who run the company, so none of them was screened. " +
  "Look up who runs the company, and check each person with pep-check";
/** The tool gave null and says itself that the list was unavailable on this call, which is not a register without names. */
const peopleUnavailable = (register: string) => "The register's list of the people who run the company was temporarily unavailable, so none of them " +
  `was screened. Look up the company again later with ${register}, and check each person with pep-check`;
const PEOPLE_FIELDS: ReadonlySet<string> = new Set(["directors", "legal_representatives"]);
/** Fields of a register's answer that later checks run on: the value, and how to call it once the buyer has it. */
const VALUES: Readonly<Record<string, { value: string; known: string }>> = {
  company_name: { value: "company name", known: "the registered name" },
  vat_number: { value: "VAT number", known: "the VAT number" },
};

const STEP_FIELD = /^\$steps\[(\d+)\]\.(\w+)/;
const isBlank = (v: unknown) =>
  v === null || v === undefined || (Array.isArray(v) && v.length === 0) || (typeof v === "string" && v.trim() === "");

/**
 * The company register answered, but without the value a check runs on, and the
 * bundle has no input for it: the reason lies with the register, so the run has
 * to say that this check was not done. Null for every other gap: a value the
 * caller could have sent, an earlier step that is not a register, and one that
 * did not answer, which is listed itself.
 */
export function registerGap(check: {
  slug: string;
  inputMap: Record<string, string>;
  stepInput: Record<string, unknown>;
  /** The bundle's steps in order, by capability slug. */
  steps: string[];
  /** What a step answered; null when it failed or did not run. */
  answerOf: (step: number) => Record<string, unknown> | null;
  bundleSchema: unknown;
}): { step: number; reason: string } | null {
  const sendable = (check.bundleSchema as { properties?: object } | null | undefined)?.properties ?? {};
  for (const [input, ref] of Object.entries(check.inputMap)) {
    const [, index, field] = STEP_FIELD.exec(ref) ?? [];
    if (field === undefined || !isBlank(check.stepInput[input]) || Object.hasOwn(sendable, field)) continue;
    const step = Number(index);
    const register = check.steps[step] ?? "";
    const answer = Object.hasOwn(COMPANY_RECORD_FIELD, register) ? check.answerOf(step) : null;
    if (!answer) continue;
    if (PEOPLE_FIELDS.has(field)) {
      const unavailable = answer[field] === null && answer.tier_2_available === false;
      return { step, reason: unavailable ? peopleUnavailable(register) : NO_PEOPLE };
    }
    const { value, known } = VALUES[field] ?? { value: field.replaceAll("_", " "), known: "it" };
    return { step, reason: `The company register gave no ${value}, so this check did not run. If you know ${known}, run ${check.slug} with it` };
  }
  return null;
}
