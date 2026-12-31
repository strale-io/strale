import { COMPANY_RECORD_FIELD } from "../db/kyb-solution-builders.js";
import { isRegisterNumber } from "./typed-register-number.js";

/** The same words as in the officer screen of a bundle whose people come from a register. */
export const NO_PEOPLE = "The register gave no names of the people who run the company, so none of them was screened. " +
  "Look up who runs the company, and check each person with pep-check";
/** The tool gave null and says itself that the list was unavailable on this call, which is not a register without names. */
const peopleUnavailable = (register: string) => "The register's list of the people who run the company was temporarily unavailable, so none of them " +
  `was screened. Look up the company again later with ${register}, and check each person with pep-check`;
const PEOPLE_FIELDS: ReadonlySet<string> = new Set(["directors", "legal_representatives"]);
/** Fields of a register's answer that later checks run on: the value, and how to call it once the buyer has it. */
const VALUES: Readonly<Record<string, { value: string; known: string }>> = {
  vat_number: { value: "VAT number", known: "the VAT number" },
};

/** Why a run stops at its register step, uncharged: `missingNameGate`. */
export const NO_COMPANY_NAME =
  "The company register gave us no company name, and the sanctions check needs one, so the other checks were not run. " +
  "If you know the name, run sanctions-check with it. You were not charged.";

/** The same stop when the buyer sent no company number either, so the register was not asked. */
export const NO_TYPED_NAME =
  "`company_name` is blank or holds a number, so there was no company name to check and nothing was run. " +
  "Send the company's name there; a company number goes in `company_number`. You were not charged.";

/**
 * A number with no name around it: up to three letters before it and one behind
 * ("SC123456", "CRN: 01234567", "IP12345R"). "1234567 Ontario Inc." and
 * "01234567 Limited" are names of companies.
 */
const isBareNumber = (text: string) => text.length <= 40 && /^[^\p{L}\d]*\p{L}{0,3}[^\p{L}]*\d[^\p{L}]*\p{L}?[^\p{L}]*$/u.test(text);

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

/**
 * The stop for a company check whose register answered without a company name:
 * the bundle is sold on its sanctions check, and that check needs a name. The run
 * ends at the register step, as it does without a company record, and is not
 * charged (`executeSolution`). Null for a register step that did not answer, and
 * when the check still has a name: the one the caller sent, which it asks for or
 * falls back on. A register number sent there is no name: screened as one, it
 * finds nothing, and that reads as clean. Nor is a number sent as JSON, whatever
 * its length: it has lost the zeros that a register number may open with.
 *
 * The same holds in a bundle that runs without a company number, when none was
 * sent. The register was then not asked, and the company can be from any country,
 * so there only a number without a name around it counts.
 *
 * Not for people or a VAT number that the register left out: that run goes on,
 * and `registerGap` lists the check.
 */
export function missingNameGate(run: {
  /** The bundle's steps in order. */
  steps: Array<{ capabilitySlug: string; inputMap: Record<string, string> }>;
  /** The steps, by index, that have just settled. */
  settled: number[];
  /** What a step answered; null when it failed or did not run. */
  answerOf: (step: number) => Record<string, unknown> | null;
  /** The step was skipped because the caller sent nothing for it. */
  notAsked: (step: number) => boolean;
  /** The value that an input of a later step would get now. */
  valueOf: (ref: string) => unknown;
}): { capabilitySlug: string; field: string; observed: unknown; reason: string } | null {
  for (const index of run.settled) {
    const register = run.steps[index]!.capabilitySlug;
    const answer = Object.hasOwn(COMPANY_RECORD_FIELD, register) ? run.answerOf(index) : null;
    const notAsked = Object.hasOwn(COMPANY_RECORD_FIELD, register) && run.notAsked(index);
    if (!notAsked && (!answer || !isBlank(answer.company_name))) continue;
    const isMissing = (name: unknown) =>
      typeof name !== "string" || isBlank(name) || (isRegisterNumber(register, name) && (!notAsked || isBareNumber(name)));
    const noName = run.steps.some(({ capabilitySlug, inputMap }, i) =>
      capabilitySlug === "sanctions-check" && !run.settled.includes(i) && Object.values(inputMap).some((ref) =>
        (ref === `$steps[${index}].company_name` || ref === "$input.company_name") && isMissing(run.valueOf(ref))));
    if (noName) {
      return { capabilitySlug: register, field: "company_name", observed: answer?.company_name ?? null, reason: notAsked ? NO_TYPED_NAME : NO_COMPANY_NAME };
    }
  }
  return null;
}
