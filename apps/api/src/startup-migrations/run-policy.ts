/**
 * How often each startup-migration block runs (H7d).
 *
 * The runner records every block's ledger hash after it runs
 * (`startup_migration_applied`, block 0131). A block marked "once" is then
 * skipped on later boots while its recorded hash equals its ledger hash. A
 * block marked "every_boot" keeps running on every boot, as all blocks did
 * before: reconcilers, blocks that read live code, blocks that can return
 * normally with their work deferred, and blocks whose effect needs rows that
 * may not exist yet.
 *
 * "once" needs all of: every normal return means the work is complete; no
 * input outside the block's own text and frozen data; not a reconciler; a
 * re-run on a database where it completed changes nothing; and every object
 * it creates is one schema validation checks (a column, a table or a plain
 * index), so a hand-dropped object fails boot loudly instead of staying
 * missing. A unique index, CHECK, view or trigger is not checked, so a block
 * that creates one keeps running every boot, which is what restores it. When in doubt,
 * "every_boot": it is always safe. Every block in BLOCKS must be listed here
 * (startup-migrations.test.ts).
 *
 * "retired" is "once" that `force` does not override either: a block whose
 * re-run now does harm and whose remaining duty a later block has taken over
 * (the reason names it). It still runs on a database where it never ran.
 */
export type BlockRunPolicy = "once" | "every_boot" | "retired";

export const BLOCK_RUN_POLICY: Readonly<Record<string, { policy: BlockRunPolicy; reason: string }>> = {
  runMigration0029_actualCostCents: { policy: "once", reason: "single ADD COLUMN; its skip check covers the whole change" },
  runMigration0030_complianceColumns: { policy: "once", reason: "a re-run only repeats its first-column check; block 0137 completes a partial run" },
  runMigration0031_testResultsCompositeIdx: { policy: "once", reason: "one CREATE INDEX IF NOT EXISTS" },
  runMigration0060_marketplaceEligible: { policy: "once", reason: "ADD COLUMN IF NOT EXISTS only" },
  runMigration0062_paidVendorCosts: { policy: "every_boot", reason: "post-condition re-checks suites created after it first ran" },
  runMigration0063_invoiceExtractCostReclassify: { policy: "every_boot", reason: "post-condition re-checks suites created after it first ran" },
  runMigration0064_alwaysLlmHaikuCosts: { policy: "every_boot", reason: "its slug list is a registry that grows with new LLM capabilities" },
  runMigration0065_pr86LeakyCapsCleanup: { policy: "every_boot", reason: "its slug list is a registry that grows; post-condition re-checks later suites" },
  runMigration0066_ensureEligibilityColumnAndReconcile: { policy: "every_boot", reason: "reconciler: re-derives scheduled_testing_eligible from external_cost_cents (CLAUDE.md)" },
  runMigration0067_costClassTaxonomy: { policy: "every_boot", reason: "its CHECK constraints are not checked by schema validation; a re-run restores a dropped one" },
  runMigration0068_seedDeDkSkCostClass: { policy: "every_boot", reason: "returns normally when its target rows are not present yet" },
  runMigration0069_reconcileEligibilityFromCostClass: { policy: "every_boot", reason: "reconciler: re-derives eligibility from capabilities.cost_class" },
  runMigration0070_capabilityBudgetCounters: { policy: "every_boot", reason: "its CHECK constraint is not checked by schema validation; a re-run restores a dropped one" },
  runMigration0071_bulkClassifyFreeUnlimited: { policy: "every_boot", reason: "returns normally when target capabilities are not present yet" },
  runMigration0072_classifyFreeQuotaHighConfidence: { policy: "every_boot", reason: "returns normally when target capabilities are not present yet" },
  runMigration0073_classifyFreeUnlimitedMediumConfidence: { policy: "every_boot", reason: "returns normally when target capabilities are not present yet" },
  runMigration0074_classifyAnthropicPaidPrepaid: { policy: "every_boot", reason: "returns normally when target capabilities are not present yet" },
  runMigration0075_classifyFreeQuotaLowConfidence: { policy: "every_boot", reason: "returns normally when target capabilities are not present yet" },
  runMigration0076_classifyNonAnthropicPaidPrepaid: { policy: "every_boot", reason: "returns normally when target capabilities are not present yet" },
  runMigration0077_classifyFreeQuotaOverrides: { policy: "every_boot", reason: "returns normally when target capabilities are not present yet" },
  runMigration0078_transactionsCapabilityIdCreatedAtIdx: { policy: "once", reason: "one CREATE INDEX IF NOT EXISTS" },
  runMigration0079_eeDirectors: { policy: "every_boot", reason: "its UNIQUE and CHECK constraints are not checked by schema validation; a re-run restores them" },
  runMigration0080_cyDirectors: { policy: "every_boot", reason: "its UNIQUE and CHECK constraints are not checked by schema validation; a re-run restores them" },
  runMigration0081_attribution: { policy: "once", reason: "ADD COLUMN and CREATE TABLE/INDEX IF NOT EXISTS only" },
  runMigration0082_reclassifyThrottledFreeUnlimited: { policy: "every_boot", reason: "imports lib/capability-manifest-types.js; re-applies to capabilities onboarded later" },
  runMigration0083_x402PayerHash: { policy: "once", reason: "ADD COLUMN and CREATE INDEX IF NOT EXISTS only" },
  runMigration0084_danishQuotaHeadroom: { policy: "every_boot", reason: "returns normally when its capability is absent" },
  runMigration0085_actorIdentity: { policy: "every_boot", reason: "re-creates its view each run; schema validation does not check views" },
  runMigration0086_srcBasis: { policy: "once", reason: "ADD COLUMN and CREATE INDEX IF NOT EXISTS only" },
  runMigration0087_unhideRedactedRows: { policy: "retired", reason: "its work finished 2026-08; since then it only matched customer-deleted redacted rows and restored them (blocks 0138, 0139)" },
  runMigration0088_solutionGateCondition: { policy: "once", reason: "one ADD COLUMN IF NOT EXISTS" },
  runMigration0089_deactivateUsCourtSearch: { policy: "retired", reason: "a re-run re-deactivates us-court-search after an operator switched it back on, against its own header" },
  runMigration0090_capabilityOutputContracts: { policy: "every_boot", reason: "re-syncs rows from the live lib/capability-output-contracts.js" },
  runMigration0091_bolStaleValidationRules: { policy: "every_boot", reason: "overwrites drifted validation_rules; no-op when suites are absent" },
  runMigration0092_x402GrowthBundles: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0093_fixtureRecaptureFailures: { policy: "once", reason: "one ADD COLUMN IF NOT EXISTS" },
  runMigration0094_clearChurnInvalidatedBaselines: { policy: "every_boot", reason: "its predicate keeps matching suites whose updated_at moves" },
  runMigration0095_walletReservations: { policy: "every_boot", reason: "defers its constraint to a later boot on failure" },
  runMigration0096_x402SettlementIntents: { policy: "every_boot", reason: "its unique indexes guard x402 settlement against double settling and are not checked by schema validation" },
  runMigration0097_chainSequence: { policy: "every_boot", reason: "returns normally before any hashed row exists to seed from" },
  runMigration0098_perCustomerIdempotency: { policy: "every_boot", reason: "defers its index swap to a later boot on lock contention" },
  runMigration0099_noHalfQuarantine: { policy: "every_boot", reason: "defers its constraint to a later boot on failure" },
  runMigration0100_relistUrlToMarkdown: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0101_capabilityInvocations: { policy: "every_boot", reason: "defer-not-throw: returns normally with the work deferred" },
  runMigration0102_accountLifecycleTables: { policy: "every_boot", reason: "its unique index guards Stripe sessions against double crediting and is not checked by schema validation" },
  runMigration0103_redactedContentStaysRedacted: { policy: "once", reason: "block 0138 replaces its function and restores the trigger every boot; a re-run would put the old function back until 0138 runs" },
  runMigration0104_jobSchedule: { policy: "once", reason: "IF NOT EXISTS DDL; verification throws" },
  runMigration0105_onboardingHookFailures: { policy: "once", reason: "one ADD COLUMN IF NOT EXISTS" },
  runMigration0106_executionManifestSnapshots: { policy: "every_boot", reason: "drops and recreates its immutability triggers each run" },
  runMigration0107_executionReceiptColumns: { policy: "every_boot", reason: "re-asserts its NOT VALID CHECK constraints each run" },
  runMigration0108_receiptStateInvariants: { policy: "every_boot", reason: "re-asserts its constraints, functions and triggers each run" },
  runMigration0109_receiptEpoch: { policy: "every_boot", reason: "sets its DEFAULTs each run so a hand-dropped default is repaired" },
  runMigration0110_receiptExecutionContext: { policy: "every_boot", reason: "its CHECK constraints are not checked by schema validation; a re-run restores a dropped one" },
  runMigration0111_vendorControlTower: { policy: "every_boot", reason: "syncs from the live lib/dependency-manifest.js every boot" },
  runMigration0112_promoteFreeApiEight: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0113_releaseWronglyQuarantinedRefusalSuites: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0114_releaseCorrectedDependencyHealthFixtures: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0115_resyncCanadianCompanyDataDependencyHealth: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0116_resyncSpanishCompanyDataDependencyHealth: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0117_clearStandingCatalogueAlerts: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0118_clearDanishFalseBreakerSuccess: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0119_resyncGermanCompanyDataDependencyHealth: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0120_declareFearGreedAttribution: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0121_phase0CatalogueRepairs: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0122_correctSanctionsSourceCopy: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0123_catalogueCopy: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0124_publicDescriptions: { policy: "once", reason: "already one-shot through startup_migration_ledger" },
  runMigration0125_apiKeys: { policy: "every_boot", reason: "CREATE INDEX CONCURRENTLY IF NOT EXISTS can return with an invalid index" },
  runMigration0126_signupSource: { policy: "every_boot", reason: "its CHECK constraint is not checked by schema validation; a re-run restores a dropped one" },
  runMigration0127_integrityHashIndex: { policy: "every_boot", reason: "CREATE INDEX CONCURRENTLY repair, checked every boot by design" },
  runMigration0128_manifestTextHash: { policy: "once", reason: "guarded ADD COLUMN in one DO block" },
  runMigration0129_transactionCost: { policy: "once", reason: "guarded ADD COLUMNs in one DO block" },
  runMigration0130_syncWalletHolds: { policy: "every_boot", reason: "CREATE INDEX CONCURRENTLY IF NOT EXISTS can return with an invalid index" },
  runMigration0131_startupMigrationApplied: { policy: "once", reason: "one CREATE TABLE IF NOT EXISTS" },
  runMigration0132_dropSqsResidualSchema: { policy: "every_boot", reason: "returns deferred until a build without the SQS fields has served; then drops once" },
  runMigration0133_oauthConnector: { policy: "every_boot", reason: "creates a UNIQUE and a CHECK constraint, which schema validation does not check; when in doubt, every_boot" },
  runMigration0134_renameCapabilityHealthToSourceHealth: { policy: "every_boot", reason: "creates a view, which schema validation does not check; a re-run costs one catalogue query and skips unless capability_health is a table" },
  runMigration0135_batchOrders: { policy: "every_boot", reason: "creates a partial UNIQUE index, which schema validation does not check" },
  runMigration0136_asyncJobFiles: { policy: "every_boot", reason: "creates a CHECK constraint, which schema validation does not check; when in doubt, every_boot" },
  runMigration0137_completeComplianceColumns: { policy: "once", reason: "ADD COLUMN and CREATE INDEX IF NOT EXISTS only" },
  runMigration0138_redactedRowDeletionReason: { policy: "every_boot", reason: "replaces the redaction trigger function and recreates the trigger if it was dropped" },
  runMigration0139_redeleteCustomerDeletedRedactedRows: { policy: "once", reason: "repair; throws unless no matching row is left, and the cause is fixed by 0138 and 0087's retirement" },
  runMigration0140_deactivatePriceCompare: { policy: "once", reason: "one guarded UPDATE of a single row; a re-run must not re-delist price-compare after an operator relisted it on a permitted source" },
  runMigration0141_dropCapabilityHealthCompatView: { policy: "once", reason: "one DROP VIEW; it creates nothing and a re-run on a database where the view is already gone changes nothing" },
  runMigration0142_canadianPaidCallSuites: { policy: "once", reason: "two guarded UPDATEs of named test_suites rows; a re-run must not undo a person re-parking or re-activating them" },
  runMigration0143_publishDomainReputationText: { policy: "once", reason: "guarded UPDATEs of the domain-reputation and domain-trust rows plus a diff of one capability's limitations; a re-run must not undo a later edit to that text" },
  runMigration0144_correctAiLabelAndDependencyAuditText: { policy: "once", reason: "two UPDATEs guarded on the old value (one capability tag, one limitation text); a re-run must not undo a later edit" },
  runMigration0145_vaspRoutingLatency: { policy: "once", reason: "fills a NULL avg_latency_ms on two named rows; a later measured value must never be overwritten" },
  runMigration0146_polishCompanyDataAlgorithmic: { policy: "once", reason: "two UPDATEs of one capability row (tag and type), each guarded on its old value; a re-run must not undo a later edit" },
  runMigration0147_reconcileSerperRenewal: { policy: "once", reason: "one UPDATE guarded on the May pack's expiry; a re-run must not undo a later top-up reconciliation or reset the live counter" },
  runMigration0148_deactivateEuTrademarkSearch: { policy: "once", reason: "one UPDATE of a single row, guarded on its three flags already being false; a re-run must not undo a relisting on the official EUIPO API" },
  runMigration0149_publishDilisenseSourceText: { policy: "once", reason: "guarded UPDATEs of the sanctions-check and pep-check text (DQ-46), each on the exact pre-DQ-46 wording; a re-run must not undo a later edit" },
  runMigration0150_publishPepCheckLimitations: { policy: "once", reason: "deletes five named pep-check limitation rows by exact text and inserts the manifest's three where missing (DQ-47); a re-run must not undo a later edit" },
  runMigration0151_correctSanctionsLimitations: { policy: "once", reason: "corrects only the two sanctions-check rows matching the old limitation text; preserves later edits" },
  runMigration0152_businessSummaryDeliveries: { policy: "once", reason: "one CREATE TABLE IF NOT EXISTS; schema validation checks the table on later boots" },
  runMigration0153_withholdGdprFineLookup: { policy: "every_boot", reason: "returns normally with its work deferred when the boot sync has not cleared the capability yet; both steps are guarded on the withheld state and write only over no reason or a vendor: marker, so a re-run cannot undo a relisting or rewrite another deliberate reason" },
  runMigration0154_narrowWhoisSolutionCopy: { policy: "once", reason: "guarded UPDATEs of five solutions' WHOIS and phishing copy, each on the exact text it replaces; a re-run must not undo a later edit" },
  runMigration0155_publishCzVatAndDomainReputationText: { policy: "once", reason: "one statement per capability publishes the approved output_schema and limitation rows, each part guarded so a second run matches nothing; a re-run must not undo a later edit" },
  runMigration0156_narrowSolutionComplianceCoverage: { policy: "once", reason: "two guarded UPDATEs of solutions.compliance_coverage, each matching the exact text it removes or replaces; a re-run must not undo a later edit" },
  runMigration0157_delistTestSolution: { policy: "once", reason: "one UPDATE guarded on the exact scaffolding slug, name and description, the row still active and having no steps; a re-run must not undo a later relisting" },
  runMigration0158_autoTopupSettings: { policy: "once", reason: "one CREATE TABLE IF NOT EXISTS and one CREATE INDEX IF NOT EXISTS on a new table; schema validation checks the table on later boots" },
  runMigration0159_correctPepCheckAccuracyLimitation: { policy: "once", reason: "corrects only the one pep-check accuracy row matching the text block 0150 published; preserves later edits" },
  runMigration0160_publishScreeningSchemas: { policy: "once", reason: "publishes the sanctions-check and pep-check input and output schemas of #1140, guarded by IS DISTINCT FROM; a re-run must not undo a later edit" },
  runMigration0161_dropCompanyNamePepSteps: { policy: "once", reason: "deletes the six company-name pep-check steps matched on exact input map and rewrites copy guarded on the exact old description; a re-run must not undo a later re-addition or edit" },
  runMigration0162_kybOfficerPepScreen: { policy: "every_boot", reason: "lists officer-pep-screen once (ledgered, so a later quarantine is never undone) and returns normally with the officer bundles deferred while it cannot run; every write is guarded on the old copy it rewrites in the same run, so a re-run cannot re-add a step removed on purpose, and an interrupted run is finished by the next boot" },
  runMigration0163_descriptionsOneTruth: { policy: "every_boot", reason: "returns normally when its target rows are not present yet; classes are filled only where cost_class IS NULL and each example is replaced only while it still reads like a failure, so a re-run never overwrites a later good example or a deliberate class" },
  runMigration0164_x402IntentChainCheck: { policy: "once", reason: "five ADD COLUMN IF NOT EXISTS statements; every column is one schema validation checks, so a dropped one fails boot loudly" },
  runMigration0166_aiSpendDaily: { policy: "once", reason: "one CREATE TABLE IF NOT EXISTS on a new table; schema validation checks the table on later boots" },
  runMigration0167_narrowDataSourceLabels: { policy: "every_boot", reason: "returns normally when its rows are not present yet; each UPDATE is guarded on the exact old label, so a re-run writes 0 rows and never overwrites a later edit" },
  runMigration0168_deactivateVendorTermsTools: { policy: "every_boot", reason: "returns normally with its work deferred when the boot sync has not cleared the three capabilities yet; both steps are guarded on the withheld state and write only over no reason or a vendor: marker, so a re-run cannot undo a relisting or rewrite another deliberate reason" },
  runMigration0169_publishComplianceTexts: { policy: "once", reason: "one statement per capability publishes the approved output_schema, output_field_reliability and limitation rows, each part guarded so a second run matches nothing; a re-run must not undo a later edit" },
  runMigration0170_listCobaltWhenKeyed: { policy: "every_boot", reason: "reads COBALT_API_KEY at each boot (Railway restarts on a variable change): lists the dark onboarding row once when the key is set (ledgered, so a later quarantine is never undone), withdraws a listed row when the key is unset and re-lists only a row it withdrew itself; every write is guarded, so a re-run writes 0 rows" },
  runMigration0171_repairBrokenBundles: { policy: "once", reason: "delists five bundles and rewrites steps, copy and prices guarded on the exact old values; a re-run must not re-delist a bundle that was later relisted or undo a later edit" },
  runMigration0172_dpaTestSuitesRefresh: { policy: "once", reason: "rewrites one capability's test suites, each statement matching exact old values; a re-run changes nothing and must not undo a later edit" },
  runMigration0177_x402WebsiteLaunchCheck: { policy: "every_boot", reason: "waits for the manual solution seed: puts website-launch-check on x402 once its row is active and both sibling web bundles are on x402, then ledgers itself, so every later boot is a no-op and a later delisting is never undone" },
};
