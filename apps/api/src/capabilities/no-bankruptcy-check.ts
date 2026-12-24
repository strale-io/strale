import { registerCapability, type CapabilityInput } from "./index.js";
import {
  brregProvenance,
  fetchBrregEntity,
  findBrregByName,
  foundByName,
  NORWAY,
  orgNumberAsName,
  orgNumberSent,
} from "../lib/brreg-fetch.js";
import { refuseOtherCountry } from "../lib/country-sent.js";
import { isSent } from "../lib/name-in-number-field.js";
import { plainCompanyName } from "./lib/company-name-input.js";
import { firstString } from "./lib/input-aliases.js";

/**
 * Norwegian bankruptcy / dissolution status check via Brønnøysundregistrene
 * Enhetsregisteret. Surfaces the structured bankruptcy fields that the
 * registry exposes per entity:
 *
 *   konkurs                                  → has_bankruptcy_filing
 *   konkursdato                              → bankruptcy_date
 *   underAvvikling                           → is_under_dissolution
 *   underTvangsavviklingEllerTvangsopplosning → is_under_compulsory_dissolution
 *   paategninger                             → registry_annotations
 *
 * The companion `norwegian-company-data` capability returns the broader
 * registry record but exposes bankruptcy as a coarse `status` enum only.
 * This capability is the dedicated litigation/bankruptcy leg for
 * Counterparty Assurance — the boolean signals plus the bankruptcy filing
 * date are what risk-decisioning code needs.
 *
 * Shares the upstream Brreg fetch with norwegian-company-data via
 * lib/brreg-fetch.ts.
 */

registerCapability("no-bankruptcy-check", async (input: CapabilityInput) => {
  refuseOtherCountry(input, NORWAY);
  const name = firstString(input, "company_name");
  if (!isSent(input.org_number) && !name) {
    throw new Error("'org_number' or 'company_name' is required. Provide a 9-digit Norwegian org number or a company name.");
  }

  // A number field that holds no number is refused, also when a name was sent beside it.
  const sent = isSent(input.org_number) ? orgNumberSent(input.org_number, "org_number") : orgNumberAsName(name);
  const { orgNumber, registryName } = sent
    ? { orgNumber: sent, registryName: null }
    : await findBrregByName(plainCompanyName(name));

  const data = await fetchBrregEntity(orgNumber);

  const isDeleted = data.respons_klasse === "SlettetEnhet" || Boolean(data.slettedato);
  const hasBankruptcy = Boolean(data.konkurs);
  const isUnderDissolution = Boolean(data.underAvvikling);
  const isUnderCompulsoryDissolution = Boolean(data.underTvangsavviklingEllerTvangsopplosning);
  const annotations = Array.isArray(data.paategninger) ? data.paategninger : [];

  return {
    output: {
      org_number: orgNumber,
      company_name: data.navn ?? null,
      ...foundByName(registryName),
      is_deleted: isDeleted,
      deletion_date: data.slettedato ?? null,
      has_bankruptcy_filing: hasBankruptcy,
      bankruptcy_date: data.konkursdato ?? null,
      is_under_dissolution: isUnderDissolution,
      is_under_compulsory_dissolution: isUnderCompulsoryDissolution,
      has_any_distress_signal:
        isDeleted || hasBankruptcy || isUnderDissolution || isUnderCompulsoryDissolution,
      registry_annotations: annotations,
      data_source: "Brønnøysundregistrene Enhetsregisteret",
    },
    provenance: brregProvenance(orgNumber),
  };
});
