/**
 * What the codes on the UK register of people with significant control say, in
 * Companies House's own words (psc_descriptions.yml and
 * exemption_descriptions.yml in github.com/companieshouse/api-enumerations,
 * read 2026-12-24). The spelling of the codes is the register's.
 */
export const PSC_STATEMENTS: Readonly<Record<string, string>> = {
  "no-individual-or-entity-with-signficant-control":
    "The company knows or has reasonable cause to believe that there is no registrable person or registrable relevant legal entity in relation to the company",
  "psc-exists-but-not-identified":
    "The company knows or has reasonable cause to believe that there is a registrable person in relation to the company but it has not identified the registrable person",
  "psc-details-not-confirmed":
    "The company has identified a registrable person in relation to the company but all the required particulars of that person have not been confirmed",
  "steps-to-find-psc-not-yet-completed":
    "The company has not yet completed taking reasonable steps to find out if there is anyone who is a registrable person or a registrable relevant legal entity in relation to the company",
  "psc-contacted-but-no-response":
    "The company has given a notice under section 790D or DA of the Act which has not been complied with",
  "psc-has-failed-to-confirm-changed-details":
    "{linked_psc_name} has failed to comply with a notice given by the company under section 790E or EA of the Act",
  "restrictions-notice-issued-to-psc":
    "The company has issued a restrictions notice under paragraph 1 of Schedule 1B to the Act",
  "no-individual-or-entity-with-signficant-control-partnership":
    "The partnership knows or has reasonable cause to believe that there is no registrable person or registrable relevant legal entity in relation to the partnership",
  "psc-exists-but-not-identified-partnership":
    "The partnership knows or has reasonable cause to believe that there is a registrable person in relation to the partnership but it has not identified the registrable person",
  "psc-details-not-confirmed-partnership":
    "The partnership has identified a registrable person in relation to the partnership but all the required particulars of that person have not been confirmed",
  "steps-to-find-psc-not-yet-completed-partnership":
    "The partnership has not yet completed taking reasonable steps to find out if there is anyone who is a registrable person or a registrable relevant legal entity in relation to the partnership",
  "psc-contacted-but-no-response-partnership":
    "The partnership has given a notice under Regulation 10 of The Scottish Partnerships (Register of People with Significant Control) Regulations 2017 which has not been complied with",
  "psc-has-failed-to-confirm-changed-details-partnership":
    "The partnership has given a notice under Regulation 11 of The Scottish Partnerships (Register of People with Significant Control) Regulations 2017 which has not been complied with",
  "restrictions-notice-issued-to-psc-partnership":
    "The partnership has issued a restrictions notice under paragraph 1 of Schedule 2 to The Scottish Partnerships (Register of People with Significant Control) Regulations 2017",
  "all-beneficial-owners-identified":
    "All beneficial owners have been identified and all required information can be provided",
  "no-beneficial-owner-identified":
    "No beneficial owners have been identified",
  "at-least-one-beneficial-owner-unidentified":
    "Some beneficial owners have been identified and all required information can be provided",
  "information-not-provided-for-at-least-one-beneficial-owner":
    "All beneficial owners have been identified but only some required information can be provided",
  "at-least-one-beneficial-owner-unidentified-and-information-not-provided-for-at-least-one-beneficial-owner":
    "Some beneficial owners have been identified and only some required information can be provided",
  "nobody-has-become-or-ceased-to-be-a-beneficial-owner":
    "Nobody has become or ceased to be a beneficial owner during the update period",
  "somebody-has-become-or-ceased-to-be-a-beneficial-owner":
    "Somebody has become or ceased to be a beneficial owner during the update period",
  "no-change-beneficial-owner-relevant-period":
    "The entity believes nobody has become or ceased to be a beneficial owner during the relevant period",
  "change-beneficial-owner-relevant-period":
    "The entity believes somebody has become or ceased to be a beneficial owner during the relevant period",
  "no-trust-involved-relevant-period":
    "The entity believes nobody has become or ceased to be a beneficial owner due to being a trustee during the relevant period",
  "trust-involved-relevant-period":
    "The entity believes somebody has become or ceased to be a beneficial owner due to being a trustee during the relevant period",
  "no-change-beneficiary-relevant-period":
    "The entity believes nobody has become or ceased to be a beneficiary during the relevant period",
  "change-beneficiary-relevant-period":
    "The entity believes somebody has become or ceased to be a beneficiary during the relevant period",
  "awaiting-confirmation-from-psc":
    "The company knows or believes it has a PSC but has not yet had confirmation",
};

/** The statements that say an owner is there but not identified or not confirmed, or may be there and is still looked for. */
export const PSC_STATEMENTS_OF_MISSING_OWNERS: ReadonlySet<string> = new Set([
  "psc-exists-but-not-identified",
  "psc-details-not-confirmed",
  "steps-to-find-psc-not-yet-completed",
  "psc-contacted-but-no-response",
  "psc-has-failed-to-confirm-changed-details",
  "restrictions-notice-issued-to-psc",
  "psc-exists-but-not-identified-partnership",
  "psc-details-not-confirmed-partnership",
  "steps-to-find-psc-not-yet-completed-partnership",
  "psc-contacted-but-no-response-partnership",
  "psc-has-failed-to-confirm-changed-details-partnership",
  "restrictions-notice-issued-to-psc-partnership",
  "no-beneficial-owner-identified",
  "at-least-one-beneficial-owner-unidentified",
  "information-not-provided-for-at-least-one-beneficial-owner",
  "at-least-one-beneficial-owner-unidentified-and-information-not-provided-for-at-least-one-beneficial-owner",
  "awaiting-confirmation-from-psc",
]);

/** What the register says in place of a protected owner's details, by the entry's kind. */
export const PSC_WITHHELD: Readonly<Record<string, string>> = {
  "super-secure-person-with-significant-control":
    "The person with significant control's details are not shown because restrictions on disclosing any of the individual's details are in force",
  "super-secure-beneficial-owner":
    "The beneficial owners details are not shown because restrictions on using or disclosing any of the individual's particulars are in force",
};

export const PSC_EXEMPTIONS: Readonly<Record<string, string>> = {
  "disclosure-transparency-rules-chapter-five-applies":
    "From {exempt_from} this is a traded, DTR5 issuing company. Therefore it may be exempt from updating its PSC information.",
  "psc-exempt-as-trading-on-regulated-market":
    "From {exempt_from} the company is exempt from the requirement to obtain information of its PSC because it has voting shares admitted to trading on a regulated market other than the UK",
  "psc-exempt-as-shares-admitted-on-market":
    "From {exempt_from} the company is exempt from the requirement to obtain information of its PSC because it has voting shares admitted to trading on a market listed in the Register of People with Significant Control Regulations 2016",
  "psc-exempt-as-trading-on-uk-regulated-market":
    "From {exempt_from} the company is exempt from the requirement to obtain information of its PSC because it has voting shares admitted to trading on a UK regulated market",
  "psc-exempt-as-trading-on-eu-regulated-market":
    "From {exempt_from} the company is exempt from the requirement to obtain information of its PSC because it has voting shares admitted to trading on an EU regulated market",
};
