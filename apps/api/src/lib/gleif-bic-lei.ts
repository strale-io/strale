/**
 * GLEIF's BIC-to-LEI file, used by bank-bic-lookup and iban-to-bank.
 *
 * SWIFT built the table; GLEIF publishes it every month. Its licence lets
 * anyone use it for any purpose, "commercial" included, if every copy, whole
 * or in part, carries the notice below with the version's month and year. The
 * terms check is in vendor-terms.data.json. Change the date with the data.
 */
export const GLEIF_BIC_LEI_NOTICE =
  "SWIFT © and database rights November 2026. All rights reserved. This Mapping Table has been developed by SWIFT. Any use of the Mapping Table, in whole or in part, is subject to the BIC/LEI Mapping Table License Agreement as published with the Mapping Table available on GLEIF's website. The Mapping Table is updated monthly. For the latest BIC information and updates, always refer to www.swift.com/bic .";

/** Provenance fields for an answer that rests on the file. */
export const GLEIF_BIC_LEI_CREDIT = {
  upstream_vendor: "gleif",
  attribution: GLEIF_BIC_LEI_NOTICE,
  license_url:
    "https://www.gleif.org/lei-data/lei-mapping/download-bic-to-lei-relationship-files/2017-12-21_annex-2_bic-to-lei-mapping-table-license-agreement_final.pdf",
} as const;

/**
 * Provenance fields for the other answers: format checks and the rows taken
 * from the banks' own websites. The manifests declare the file's lane.
 */
export const NOT_FROM_A_LIST = { acquisition_method: "computed", data_access_lane: "not_applicable" } as const;
