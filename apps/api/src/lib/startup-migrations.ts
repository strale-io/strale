/**
 * Startup migrations — blocking, idempotent DDL/DML applied at API boot.
 *
 * Replaces `apps/api/scripts/apply-migrations.ts` which was effectively dead
 * code. The script existed but the Dockerfile CMD never invoked it, and
 * apps/api/tsconfig.json's `rootDir: "./src"` excluded it from the build
 * entirely. As a result every block we shipped through that file (PR #29
 * actual_cost_cents, PR #42 marketplace_eligible, PR #49 paid-vendor
 * cost UPDATEs) silently never ran in production. The 2026-05-04 PR-#42
 * deploy outage made this visible: the API started referencing a column
 * that the migration was supposed to add, but the migration never ran,
 * so every public-surface request 500'd until the columns were applied
 * manually.
 *
 * Design rules (the user pinned these in the recovery directive):
 *
 * - **Blocking, not fire-and-forget.** A failed migration must abort
 *   API startup. ANALYZE-on-recovery is fire-and-forget because stale
 *   stats degrade performance gracefully; missing schema is a 500-fest.
 * - **Runs BEFORE `validateSchema()`** in `index.ts`. validateSchema
 *   asserts the DB matches what the code expects; the migrations make
 *   the assertion true on first boot after a column is added.
 * - **Runs BEFORE the API listens, BEFORE any scheduler / job boots.**
 *   No other code can race the migration.
 * - **Every block is idempotent.** `IF NOT EXISTS` for DDL,
 *   `WHERE <filter>` for DML. A re-run on a healthy DB is a no-op.
 * - **Per-block structured logging** so a Railway log-grep can
 *   distinguish "block X ran and changed N rows" from "block X
 *   skipped because the change was already present" from "block X
 *   threw and aborted boot."
 *
 * Adding a new block: write a `runMigrationXXXX_<name>` function in its
 * own file under `src/startup-migrations/blocks/` that uses
 * `IF NOT EXISTS` / `WHERE` for idempotency, register it in `BLOCKS`
 * below, declare its run policy in `src/startup-migrations/run-policy.ts`
 * ("every_boot" unless it provably qualifies as "once"), ledger it
 * (`npm run migrations:check -- --update`, then name it by hand in
 * `known_overlaps` for each column it prints), add it to the pinned block list
 * AND the pinned highest number in `startup-migrations.test.ts`, ship a
 * regression test that asserts both shape (the SQL
 * has the idempotency markers) and behaviour (a second invocation
 * with the same input is a no-op).
 */

import postgres, { type Sql } from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { getDb } from "../db/index.js";
import { handlePgNotice } from "../db/pg-notice.js";
import { log } from "./log.js";
import { runStartupMigrationBlock } from "./startup-migration-block.js";
import type { BlockResult, MigrationExecutor } from "../startup-migrations/types.js";
import { runMigration0029_actualCostCents } from "../startup-migrations/blocks/0029-actual-cost-cents.js";
import { runMigration0030_complianceColumns } from "../startup-migrations/blocks/0030-compliance-columns.js";
import { runMigration0031_testResultsCompositeIdx } from "../startup-migrations/blocks/0031-test-results-composite-idx.js";
import { runMigration0060_marketplaceEligible } from "../startup-migrations/blocks/0060-marketplace-eligible.js";
import { runMigration0062_paidVendorCosts } from "../startup-migrations/blocks/0062-paid-vendor-costs.js";
import { runMigration0063_invoiceExtractCostReclassify } from "../startup-migrations/blocks/0063-invoice-extract-cost-reclassify.js";
import { runMigration0064_alwaysLlmHaikuCosts } from "../startup-migrations/blocks/0064-always-llm-haiku-costs.js";
import { runMigration0065_pr86LeakyCapsCleanup } from "../startup-migrations/blocks/0065-pr86-leaky-caps-cleanup.js";
import { runMigration0066_ensureEligibilityColumnAndReconcile } from "../startup-migrations/blocks/0066-ensure-eligibility-column-and-reconcile.js";
import { runMigration0067_costClassTaxonomy } from "../startup-migrations/blocks/0067-cost-class-taxonomy.js";
import { runMigration0068_seedDeDkSkCostClass } from "../startup-migrations/blocks/0068-seed-de-dk-sk-cost-class.js";
import { runMigration0069_reconcileEligibilityFromCostClass } from "../startup-migrations/blocks/0069-reconcile-eligibility-from-cost-class.js";
import { runMigration0070_capabilityBudgetCounters } from "../startup-migrations/blocks/0070-capability-budget-counters.js";
import { runMigration0071_bulkClassifyFreeUnlimited } from "../startup-migrations/blocks/0071-bulk-classify-free-unlimited.js";
import { runMigration0072_classifyFreeQuotaHighConfidence } from "../startup-migrations/blocks/0072-classify-free-quota-high-confidence.js";
import { runMigration0073_classifyFreeUnlimitedMediumConfidence } from "../startup-migrations/blocks/0073-classify-free-unlimited-medium-confidence.js";
import { runMigration0074_classifyAnthropicPaidPrepaid } from "../startup-migrations/blocks/0074-classify-anthropic-paid-prepaid.js";
import { runMigration0075_classifyFreeQuotaLowConfidence } from "../startup-migrations/blocks/0075-classify-free-quota-low-confidence.js";
import { runMigration0076_classifyNonAnthropicPaidPrepaid } from "../startup-migrations/blocks/0076-classify-non-anthropic-paid-prepaid.js";
import { runMigration0077_classifyFreeQuotaOverrides } from "../startup-migrations/blocks/0077-classify-free-quota-overrides.js";
import { runMigration0078_transactionsCapabilityIdCreatedAtIdx } from "../startup-migrations/blocks/0078-transactions-capability-id-created-at-idx.js";
import { runMigration0079_eeDirectors } from "../startup-migrations/blocks/0079-ee-directors.js";
import { runMigration0080_cyDirectors } from "../startup-migrations/blocks/0080-cy-directors.js";
import { runMigration0095_walletReservations } from "../startup-migrations/blocks/0095-wallet-reservations.js";
import { runMigration0096_x402SettlementIntents } from "../startup-migrations/blocks/0096-x402-settlement-intents.js";
import { runMigration0097_chainSequence } from "../startup-migrations/blocks/0097-chain-sequence.js";
import { runMigration0098_perCustomerIdempotency } from "../startup-migrations/blocks/0098-per-customer-idempotency.js";
import { runMigration0099_noHalfQuarantine } from "../startup-migrations/blocks/0099-no-half-quarantine.js";
import { runMigration0100_relistUrlToMarkdown } from "../startup-migrations/blocks/0100-relist-url-to-markdown.js";
import { runMigration0101_capabilityInvocations } from "../startup-migrations/blocks/0101-capability-invocations.js";
import { runMigration0102_accountLifecycleTables } from "../startup-migrations/blocks/0102-account-lifecycle-tables.js";
import { runMigration0103_redactedContentStaysRedacted } from "../startup-migrations/blocks/0103-redacted-content-stays-redacted.js";
import { runMigration0104_jobSchedule } from "../startup-migrations/blocks/0104-job-schedule.js";
import { runMigration0105_onboardingHookFailures } from "../startup-migrations/blocks/0105-onboarding-hook-failures.js";
import { runMigration0106_executionManifestSnapshots } from "../startup-migrations/blocks/0106-execution-manifest-snapshots.js";
import { runMigration0107_executionReceiptColumns } from "../startup-migrations/blocks/0107-execution-receipt-columns.js";
import { runMigration0108_receiptStateInvariants } from "../startup-migrations/blocks/0108-receipt-state-invariants.js";
import { runMigration0109_receiptEpoch } from "../startup-migrations/blocks/0109-receipt-epoch.js";
import { runMigration0110_receiptExecutionContext } from "../startup-migrations/blocks/0110-receipt-execution-context.js";
import { runMigration0111_vendorControlTower } from "../startup-migrations/blocks/0111-vendor-control-tower.js";
import { runMigration0081_attribution } from "../startup-migrations/blocks/0081-attribution.js";
import { runMigration0082_reclassifyThrottledFreeUnlimited } from "../startup-migrations/blocks/0082-reclassify-throttled-free-unlimited.js";
import { runMigration0083_x402PayerHash } from "../startup-migrations/blocks/0083-x402-payer-hash.js";
import { runMigration0084_danishQuotaHeadroom } from "../startup-migrations/blocks/0084-danish-quota-headroom.js";
import { runMigration0085_actorIdentity } from "../startup-migrations/blocks/0085-actor-identity.js";
import { runMigration0086_srcBasis } from "../startup-migrations/blocks/0086-src-basis.js";
import { runMigration0087_unhideRedactedRows } from "../startup-migrations/blocks/0087-unhide-redacted-rows.js";
import { runMigration0088_solutionGateCondition } from "../startup-migrations/blocks/0088-solution-gate-condition.js";
import { runMigration0089_deactivateUsCourtSearch } from "../startup-migrations/blocks/0089-deactivate-us-court-search.js";
import { runMigration0090_capabilityOutputContracts } from "../startup-migrations/blocks/0090-capability-output-contracts.js";
import { runMigration0091_bolStaleValidationRules } from "../startup-migrations/blocks/0091-bol-stale-validation-rules.js";
import { runMigration0092_x402GrowthBundles } from "../startup-migrations/blocks/0092-x402-growth-bundles.js";
import { runMigration0093_fixtureRecaptureFailures } from "../startup-migrations/blocks/0093-fixture-recapture-failures.js";
import { runMigration0094_clearChurnInvalidatedBaselines } from "../startup-migrations/blocks/0094-clear-churn-invalidated-baselines.js";
import { runMigration0112_promoteFreeApiEight } from "../startup-migrations/blocks/0112-promote-free-api-eight.js";
import { runMigration0113_releaseWronglyQuarantinedRefusalSuites } from "../startup-migrations/blocks/0113-release-wrongly-quarantined-refusal-suites.js";
import { runMigration0114_releaseCorrectedDependencyHealthFixtures } from "../startup-migrations/blocks/0114-release-corrected-dependency-health-fixtures.js";
import { runMigration0115_resyncCanadianCompanyDataDependencyHealth } from "../startup-migrations/blocks/0115-resync-canadian-company-data-dependency-health.js";
import { runMigration0116_resyncSpanishCompanyDataDependencyHealth } from "../startup-migrations/blocks/0116-resync-spanish-company-data-dependency-health.js";
import { runMigration0117_clearStandingCatalogueAlerts } from "../startup-migrations/blocks/0117-clear-standing-catalogue-alerts.js";
import { runMigration0118_clearDanishFalseBreakerSuccess } from "../startup-migrations/blocks/0118-clear-danish-false-breaker-success.js";
import { runMigration0119_resyncGermanCompanyDataDependencyHealth } from "../startup-migrations/blocks/0119-resync-german-company-data-dependency-health.js";
import { runMigration0120_declareFearGreedAttribution } from "../startup-migrations/blocks/0120-declare-fear-greed-attribution.js";
import { runMigration0121_phase0CatalogueRepairs } from "../startup-migrations/blocks/0121-phase0-catalogue-repairs.js";
import { runMigration0122_correctSanctionsSourceCopy } from "../startup-migrations/blocks/0122-correct-sanctions-source-copy.js";
import { runMigration0123_catalogueCopy } from "../startup-migrations/blocks/0123-catalogue-copy.js";
import { runMigration0124_publicDescriptions } from "../startup-migrations/blocks/0124-public-descriptions.js";
import { runMigration0125_apiKeys } from "../startup-migrations/blocks/0125-api-keys.js";
import { runMigration0126_signupSource } from "../startup-migrations/blocks/0126-signup-source.js";
import { runMigration0127_integrityHashIndex } from "../startup-migrations/blocks/0127-integrity-hash-index.js";
import { runMigration0128_manifestTextHash } from "../startup-migrations/blocks/0128-manifest-text-hash.js";
import { runMigration0129_transactionCost } from "../startup-migrations/blocks/0129-transaction-cost.js";
import { runMigration0130_syncWalletHolds } from "../startup-migrations/blocks/0130-sync-wallet-holds.js";
import { runMigration0131_startupMigrationApplied } from "../startup-migrations/blocks/0131-startup-migration-applied.js";
import { runMigration0132_dropSqsResidualSchema } from "../startup-migrations/blocks/0132-drop-sqs-residual-schema.js";
import { runMigration0133_oauthConnector } from "../startup-migrations/blocks/0133-oauth-connector.js";
import { runMigration0134_renameCapabilityHealthToSourceHealth } from "../startup-migrations/blocks/0134-rename-capability-health-to-source-health.js";
import { runMigration0135_batchOrders } from "../startup-migrations/blocks/0135-batch-orders.js";
import { runMigration0136_asyncJobFiles } from "../startup-migrations/blocks/0136-async-job-files.js";
import { runMigration0137_completeComplianceColumns } from "../startup-migrations/blocks/0137-complete-compliance-columns.js";
import { runMigration0138_redactedRowDeletionReason } from "../startup-migrations/blocks/0138-redacted-row-deletion-reason.js";
import { runMigration0139_redeleteCustomerDeletedRedactedRows } from "../startup-migrations/blocks/0139-redelete-customer-deleted-redacted-rows.js";
import { runMigration0140_deactivatePriceCompare } from "../startup-migrations/blocks/0140-deactivate-price-compare.js";
import { runMigration0141_dropCapabilityHealthCompatView } from "../startup-migrations/blocks/0141-drop-capability-health-compat-view.js";
import { runMigration0142_canadianPaidCallSuites } from "../startup-migrations/blocks/0142-canadian-paid-call-suites.js";
import { runMigration0143_publishDomainReputationText } from "../startup-migrations/blocks/0143-publish-domain-reputation-text.js";
import { runMigration0144_correctAiLabelAndDependencyAuditText } from "../startup-migrations/blocks/0144-correct-ai-label-and-dependency-audit-text.js";
import { runMigration0145_vaspRoutingLatency } from "../startup-migrations/blocks/0145-vasp-routing-latency.js";
import { runMigration0146_polishCompanyDataAlgorithmic } from "../startup-migrations/blocks/0146-polish-company-data-algorithmic.js";
import { runMigration0147_reconcileSerperRenewal } from "../startup-migrations/blocks/0147-reconcile-serper-renewal.js";
import { runMigration0148_deactivateEuTrademarkSearch } from "../startup-migrations/blocks/0148-deactivate-eu-trademark-search.js";
import { runMigration0149_publishDilisenseSourceText } from "../startup-migrations/blocks/0149-publish-dilisense-source-text.js";
import { runMigration0150_publishPepCheckLimitations } from "../startup-migrations/blocks/0150-publish-pep-check-limitations.js";
import { runMigration0151_correctSanctionsLimitations } from "../startup-migrations/blocks/0151-correct-sanctions-limitations.js";
import { runMigration0152_businessSummaryDeliveries } from "../startup-migrations/blocks/0152-business-summary-deliveries.js";
import { runMigration0153_withholdGdprFineLookup } from "../startup-migrations/blocks/0153-withhold-gdpr-fine-lookup.js";
import { runMigration0154_narrowWhoisSolutionCopy } from "../startup-migrations/blocks/0154-narrow-whois-solution-copy.js";
import { runMigration0155_publishCzVatAndDomainReputationText } from "../startup-migrations/blocks/0155-publish-cz-vat-and-domain-reputation-text.js";
import { runMigration0156_narrowSolutionComplianceCoverage } from "../startup-migrations/blocks/0156-narrow-solution-compliance-coverage.js";
import { runMigration0157_delistTestSolution } from "../startup-migrations/blocks/0157-delist-test-solution.js";
import { runMigration0158_autoTopupSettings } from "../startup-migrations/blocks/0158-auto-topup-settings.js";
import { runMigration0159_correctPepCheckAccuracyLimitation } from "../startup-migrations/blocks/0159-correct-pep-check-accuracy-limitation.js";
import { runMigration0160_publishScreeningSchemas } from "../startup-migrations/blocks/0160-publish-screening-schemas.js";
import { runMigration0161_dropCompanyNamePepSteps } from "../startup-migrations/blocks/0161-drop-company-name-pep-steps.js";
import { runMigration0162_kybOfficerPepScreen } from "../startup-migrations/blocks/0162-kyb-officer-pep-screen.js";
import { runMigration0163_descriptionsOneTruth } from "../startup-migrations/blocks/0163-descriptions-one-truth.js";
import { runMigration0164_x402IntentChainCheck } from "../startup-migrations/blocks/0164-x402-intent-chain-check.js";
import { runMigration0166_aiSpendDaily } from "../startup-migrations/blocks/0166-ai-spend-daily.js";
import { runMigration0167_narrowDataSourceLabels } from "../startup-migrations/blocks/0167-narrow-data-source-labels.js";
import { runMigration0168_deactivateVendorTermsTools } from "../startup-migrations/blocks/0168-deactivate-vendor-terms-tools.js";
import { runMigration0169_publishComplianceTexts } from "../startup-migrations/blocks/0169-publish-compliance-texts.js";
import { runMigration0170_listCobaltWhenKeyed } from "../startup-migrations/blocks/0170-list-cobalt-when-keyed.js";
import { runMigration0171_repairBrokenBundles } from "../startup-migrations/blocks/0171-repair-broken-bundles.js";
import { runMigration0172_dpaTestSuitesRefresh } from "../startup-migrations/blocks/0172-dpa-test-suites-refresh.js";
import { runMigration0175_paidMonitors } from "../startup-migrations/blocks/0175-paid-monitors.js";
import { runMigration0176_x402EnableWebDevTools } from "../startup-migrations/blocks/0176-x402-enable-web-dev-tools.js";
import { runMigration0177_websiteLaunchCheckAndKeywordBatch } from "../startup-migrations/blocks/0177-website-launch-check-and-keyword-batch.js";
import { runMigration0178_relistCobalt } from "../startup-migrations/blocks/0178-relist-cobalt.js";
import { runMigration0179_gazetteKnownAnswerWindow } from "../startup-migrations/blocks/0179-gazette-known-answer-window.js";
import { runMigration0180_undoStaleDateRewrites } from "../startup-migrations/blocks/0180-undo-stale-date-rewrites.js";
import { runMigration0181_pauseVendorTermsTools } from "../startup-migrations/blocks/0181-pause-vendor-terms-tools.js";
import { runMigration0182_relistHolidayTools } from "../startup-migrations/blocks/0182-relist-holiday-tools.js";
import { runMigration0183_narrowEmailAuditCopy } from "../startup-migrations/blocks/0183-narrow-email-audit-copy.js";
import { runMigration0188_frInsolvencyStepUsCopy } from "../startup-migrations/blocks/0188-fr-insolvency-step-us-copy.js";
import { runMigration0189_pauseCryptoDataTools } from "../startup-migrations/blocks/0189-pause-crypto-data-tools.js";
import { runMigration0190_freeRegistryScheduledTests } from "../startup-migrations/blocks/0190-free-registry-scheduled-tests.js";
import { runMigration0191_listUsMedicalDeviceCheck } from "../startup-migrations/blocks/0191-list-us-medical-device-check.js";
import { runMigration0193_repricePepCheck } from "../startup-migrations/blocks/0193-reprice-pep-check.js";
import { runMigration0194_repriceOfficerPepScreen } from "../startup-migrations/blocks/0194-reprice-officer-pep-screen.js";
import { runMigration0195_recallSearchReadsACopy } from "../startup-migrations/blocks/0195-recall-search-reads-a-copy.js";
import { runMigration0197_pauseSwedishBundles } from "../startup-migrations/blocks/0197-pause-swedish-bundles.js";
import { runMigration0201_pauseShippingCostEstimate } from "../startup-migrations/blocks/0201-pause-shipping-cost-estimate.js";
import { runMigration0205_hrScreenNameGate } from "../startup-migrations/blocks/0205-hr-screen-name-gate.js";
import { runMigration0206_hongKongRowForOnboarding } from "../startup-migrations/blocks/0206-hong-kong-row-for-onboarding.js";
import { runMigration0209_fdaSafetySearchPersonalData } from "../startup-migrations/blocks/0209-fda-safety-search-personal-data.js";
import { runMigration0210_personalDataLabels } from "../startup-migrations/blocks/0210-personal-data-labels.js";
import { runMigration0212_listUsOpenFdaTools } from "../startup-migrations/blocks/0212-list-us-openfda-tools.js";
import { runMigration0213_listSearchAndRead } from "../startup-migrations/blocks/0213-list-search-and-read.js";
import { runMigration0216_repriceNineTools } from "../startup-migrations/blocks/0216-reprice-nine-tools.js";
import { runMigration0217_riskNarrativeInputLimit } from "../startup-migrations/blocks/0217-risk-narrative-input-limit.js";
import { runMigration0218_mailCheck } from "../startup-migrations/blocks/0218-mail-check.js";
import { runMigration0219_startupToolCounts } from "../startup-migrations/blocks/0219-startup-tool-counts.js";
import { runMigration0222_checkLists } from "../startup-migrations/blocks/0222-check-lists.js";
import { runMigration0225_clearNotKeptAnswers } from "../startup-migrations/blocks/0225-clear-not-kept-answers.js";
import { runMigration0226_usBankCheckTextNumber } from "../startup-migrations/blocks/0226-us-bank-check-text-number.js";
import { runMigration0227_sourceCopies } from "../startup-migrations/blocks/0227-source-copies.js";
import { runMigration0228_retireWeekLongListings } from "../startup-migrations/blocks/0228-retire-week-long-listings.js";
import { runMigration0230_pauseHackerNewsSearch } from "../startup-migrations/blocks/0230-pause-hacker-news-search.js";
import { runMigration0231_narrowWhoisEndingsCopy } from "../startup-migrations/blocks/0231-narrow-whois-endings-copy.js";
import { runMigration0232_relistBrazilianCompanyData } from "../startup-migrations/blocks/0232-relist-brazilian-company-data.js";
import { runMigration0233_diligenceRegisterCountry } from "../startup-migrations/blocks/0233-diligence-register-country.js";
import { runMigration0234_invoiceExtractTestInvoice } from "../startup-migrations/blocks/0234-invoice-extract-test-invoice.js";
import { LEDGER_BY_FUNCTION, planBlock, readApplied, recordApplied, type LedgerRow } from "../startup-migrations/applied.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { StartupFatalError } from "./startup-fatal.js";

// Every block lives in its own file under src/startup-migrations/blocks/;
// this module keeps the run order (BLOCKS) and the runner. Re-exported so
// callers and tests keep one import path.
export type { BlockResult, MigrationExecutor } from "../startup-migrations/types.js";
export * from "../startup-migrations/blocks/0029-actual-cost-cents.js";
export * from "../startup-migrations/blocks/0030-compliance-columns.js";
export * from "../startup-migrations/blocks/0031-test-results-composite-idx.js";
export * from "../startup-migrations/blocks/0060-marketplace-eligible.js";
export * from "../startup-migrations/blocks/0062-paid-vendor-costs.js";
export * from "../startup-migrations/blocks/0063-invoice-extract-cost-reclassify.js";
export * from "../startup-migrations/blocks/0064-always-llm-haiku-costs.js";
export * from "../startup-migrations/blocks/0065-pr86-leaky-caps-cleanup.js";
export * from "../startup-migrations/blocks/0066-ensure-eligibility-column-and-reconcile.js";
export * from "../startup-migrations/blocks/0067-cost-class-taxonomy.js";
export * from "../startup-migrations/blocks/0068-seed-de-dk-sk-cost-class.js";
export * from "../startup-migrations/blocks/0069-reconcile-eligibility-from-cost-class.js";
export * from "../startup-migrations/blocks/0070-capability-budget-counters.js";
export * from "../startup-migrations/blocks/0071-bulk-classify-free-unlimited.js";
export * from "../startup-migrations/blocks/0072-classify-free-quota-high-confidence.js";
export * from "../startup-migrations/blocks/0073-classify-free-unlimited-medium-confidence.js";
export * from "../startup-migrations/blocks/0074-classify-anthropic-paid-prepaid.js";
export * from "../startup-migrations/blocks/0075-classify-free-quota-low-confidence.js";
export * from "../startup-migrations/blocks/0076-classify-non-anthropic-paid-prepaid.js";
export * from "../startup-migrations/blocks/0077-classify-free-quota-overrides.js";
export * from "../startup-migrations/blocks/0078-transactions-capability-id-created-at-idx.js";
export * from "../startup-migrations/blocks/0079-ee-directors.js";
export * from "../startup-migrations/blocks/0080-cy-directors.js";
export * from "../startup-migrations/blocks/0095-wallet-reservations.js";
export * from "../startup-migrations/blocks/0096-x402-settlement-intents.js";
export * from "../startup-migrations/blocks/0097-chain-sequence.js";
export * from "../startup-migrations/blocks/0098-per-customer-idempotency.js";
export * from "../startup-migrations/blocks/0099-no-half-quarantine.js";
export * from "../startup-migrations/blocks/0100-relist-url-to-markdown.js";
export * from "../startup-migrations/blocks/0101-capability-invocations.js";
export * from "../startup-migrations/blocks/0102-account-lifecycle-tables.js";
export * from "../startup-migrations/blocks/0103-redacted-content-stays-redacted.js";
export * from "../startup-migrations/blocks/0104-job-schedule.js";
export * from "../startup-migrations/blocks/0105-onboarding-hook-failures.js";
export * from "../startup-migrations/blocks/0106-execution-manifest-snapshots.js";
export * from "../startup-migrations/blocks/0107-execution-receipt-columns.js";
export * from "../startup-migrations/blocks/0108-receipt-state-invariants.js";
export * from "../startup-migrations/blocks/0109-receipt-epoch.js";
export * from "../startup-migrations/blocks/0110-receipt-execution-context.js";
export * from "../startup-migrations/blocks/0111-vendor-control-tower.js";
export * from "../startup-migrations/blocks/0081-attribution.js";
export * from "../startup-migrations/blocks/0082-reclassify-throttled-free-unlimited.js";
export * from "../startup-migrations/blocks/0083-x402-payer-hash.js";
export * from "../startup-migrations/blocks/0084-danish-quota-headroom.js";
export * from "../startup-migrations/blocks/0085-actor-identity.js";
export * from "../startup-migrations/blocks/0086-src-basis.js";
export * from "../startup-migrations/blocks/0087-unhide-redacted-rows.js";
export * from "../startup-migrations/blocks/0088-solution-gate-condition.js";
export * from "../startup-migrations/blocks/0089-deactivate-us-court-search.js";
export * from "../startup-migrations/blocks/0090-capability-output-contracts.js";
export * from "../startup-migrations/blocks/0091-bol-stale-validation-rules.js";
export * from "../startup-migrations/blocks/0092-x402-growth-bundles.js";
export * from "../startup-migrations/blocks/0093-fixture-recapture-failures.js";
export * from "../startup-migrations/blocks/0094-clear-churn-invalidated-baselines.js";
export * from "../startup-migrations/blocks/0112-promote-free-api-eight.js";
export * from "../startup-migrations/blocks/0113-release-wrongly-quarantined-refusal-suites.js";
export * from "../startup-migrations/blocks/0114-release-corrected-dependency-health-fixtures.js";
export * from "../startup-migrations/blocks/0115-resync-canadian-company-data-dependency-health.js";
export * from "../startup-migrations/blocks/0116-resync-spanish-company-data-dependency-health.js";
export * from "../startup-migrations/blocks/0117-clear-standing-catalogue-alerts.js";
export * from "../startup-migrations/blocks/0118-clear-danish-false-breaker-success.js";
export * from "../startup-migrations/blocks/0119-resync-german-company-data-dependency-health.js";
export * from "../startup-migrations/blocks/0120-declare-fear-greed-attribution.js";
export * from "../startup-migrations/blocks/0121-phase0-catalogue-repairs.js";
export * from "../startup-migrations/blocks/0122-correct-sanctions-source-copy.js";
export * from "../startup-migrations/blocks/0123-catalogue-copy.js";
export * from "../startup-migrations/blocks/0124-public-descriptions.js";
export * from "../startup-migrations/blocks/0125-api-keys.js";
export * from "../startup-migrations/blocks/0126-signup-source.js";
export * from "../startup-migrations/blocks/0127-integrity-hash-index.js";
export * from "../startup-migrations/blocks/0128-manifest-text-hash.js";
export * from "../startup-migrations/blocks/0129-transaction-cost.js";
export * from "../startup-migrations/blocks/0130-sync-wallet-holds.js";
export * from "../startup-migrations/blocks/0131-startup-migration-applied.js";
export * from "../startup-migrations/blocks/0132-drop-sqs-residual-schema.js";
export * from "../startup-migrations/blocks/0133-oauth-connector.js";
export * from "../startup-migrations/blocks/0134-rename-capability-health-to-source-health.js";
export * from "../startup-migrations/blocks/0135-batch-orders.js";
export * from "../startup-migrations/blocks/0136-async-job-files.js";
export * from "../startup-migrations/blocks/0137-complete-compliance-columns.js";
export * from "../startup-migrations/blocks/0138-redacted-row-deletion-reason.js";
export * from "../startup-migrations/blocks/0139-redelete-customer-deleted-redacted-rows.js";
export * from "../startup-migrations/blocks/0140-deactivate-price-compare.js";
export * from "../startup-migrations/blocks/0141-drop-capability-health-compat-view.js";
export * from "../startup-migrations/blocks/0142-canadian-paid-call-suites.js";
export * from "../startup-migrations/blocks/0143-publish-domain-reputation-text.js";
export * from "../startup-migrations/blocks/0144-correct-ai-label-and-dependency-audit-text.js";
export * from "../startup-migrations/blocks/0145-vasp-routing-latency.js";
export * from "../startup-migrations/blocks/0146-polish-company-data-algorithmic.js";
export * from "../startup-migrations/blocks/0147-reconcile-serper-renewal.js";
export * from "../startup-migrations/blocks/0148-deactivate-eu-trademark-search.js";
export * from "../startup-migrations/blocks/0149-publish-dilisense-source-text.js";
export * from "../startup-migrations/blocks/0150-publish-pep-check-limitations.js";
export * from "../startup-migrations/blocks/0151-correct-sanctions-limitations.js";
export * from "../startup-migrations/blocks/0152-business-summary-deliveries.js";
export * from "../startup-migrations/blocks/0153-withhold-gdpr-fine-lookup.js";
export * from "../startup-migrations/blocks/0154-narrow-whois-solution-copy.js";
export * from "../startup-migrations/blocks/0155-publish-cz-vat-and-domain-reputation-text.js";
export * from "../startup-migrations/blocks/0156-narrow-solution-compliance-coverage.js";
export * from "../startup-migrations/blocks/0157-delist-test-solution.js";
export * from "../startup-migrations/blocks/0158-auto-topup-settings.js";
export * from "../startup-migrations/blocks/0159-correct-pep-check-accuracy-limitation.js";
export * from "../startup-migrations/blocks/0160-publish-screening-schemas.js";
export * from "../startup-migrations/blocks/0161-drop-company-name-pep-steps.js";
export * from "../startup-migrations/blocks/0162-kyb-officer-pep-screen.js";
export * from "../startup-migrations/blocks/0163-descriptions-one-truth.js";
export * from "../startup-migrations/blocks/0164-x402-intent-chain-check.js";
export * from "../startup-migrations/blocks/0166-ai-spend-daily.js";
export * from "../startup-migrations/blocks/0167-narrow-data-source-labels.js";
export * from "../startup-migrations/blocks/0168-deactivate-vendor-terms-tools.js";
export * from "../startup-migrations/blocks/0169-publish-compliance-texts.js";
export * from "../startup-migrations/blocks/0170-list-cobalt-when-keyed.js";
export * from "../startup-migrations/blocks/0171-repair-broken-bundles.js";
export * from "../startup-migrations/blocks/0172-dpa-test-suites-refresh.js";
export * from "../startup-migrations/blocks/0175-paid-monitors.js";
export * from "../startup-migrations/blocks/0176-x402-enable-web-dev-tools.js";
export * from "../startup-migrations/blocks/0177-website-launch-check-and-keyword-batch.js";
export * from "../startup-migrations/blocks/0179-gazette-known-answer-window.js";
export * from "../startup-migrations/blocks/0180-undo-stale-date-rewrites.js";
export * from "../startup-migrations/blocks/0181-pause-vendor-terms-tools.js";
export * from "../startup-migrations/blocks/0183-narrow-email-audit-copy.js";
export * from "../startup-migrations/blocks/0188-fr-insolvency-step-us-copy.js";
export * from "../startup-migrations/blocks/0189-pause-crypto-data-tools.js";
export * from "../startup-migrations/blocks/0190-free-registry-scheduled-tests.js";
export * from "../startup-migrations/blocks/0191-list-us-medical-device-check.js";
export * from "../startup-migrations/blocks/0193-reprice-pep-check.js";
export * from "../startup-migrations/blocks/0194-reprice-officer-pep-screen.js";
export * from "../startup-migrations/blocks/0195-recall-search-reads-a-copy.js";
export * from "../startup-migrations/blocks/0197-pause-swedish-bundles.js";
export * from "../startup-migrations/blocks/0201-pause-shipping-cost-estimate.js";
export * from "../startup-migrations/blocks/0205-hr-screen-name-gate.js";
export * from "../startup-migrations/blocks/0206-hong-kong-row-for-onboarding.js";
export * from "../startup-migrations/blocks/0209-fda-safety-search-personal-data.js";
export * from "../startup-migrations/blocks/0210-personal-data-labels.js";
export * from "../startup-migrations/blocks/0212-list-us-openfda-tools.js";
export * from "../startup-migrations/blocks/0213-list-search-and-read.js";
export * from "../startup-migrations/blocks/0216-reprice-nine-tools.js";
export * from "../startup-migrations/blocks/0217-risk-narrative-input-limit.js";
export * from "../startup-migrations/blocks/0218-mail-check.js";
export * from "../startup-migrations/blocks/0219-startup-tool-counts.js";
export * from "../startup-migrations/blocks/0222-check-lists.js";
export * from "../startup-migrations/blocks/0225-clear-not-kept-answers.js";
export * from "../startup-migrations/blocks/0226-us-bank-check-text-number.js";
export * from "../startup-migrations/blocks/0227-source-copies.js";
export * from "../startup-migrations/blocks/0228-retire-week-long-listings.js";
export * from "../startup-migrations/blocks/0230-pause-hacker-news-search.js";
export * from "../startup-migrations/blocks/0231-narrow-whois-endings-copy.js";
export * from "../startup-migrations/blocks/0232-relist-brazilian-company-data.js";
export * from "../startup-migrations/blocks/0233-diligence-register-country.js";
export * from "../startup-migrations/blocks/0234-invoice-extract-test-invoice.js";

export const BLOCKS: ReadonlyArray<(tx: MigrationExecutor) => Promise<BlockResult>> = [
  runMigration0029_actualCostCents,
  runMigration0030_complianceColumns,
  runMigration0031_testResultsCompositeIdx,
  runMigration0060_marketplaceEligible,
  runMigration0062_paidVendorCosts,
  runMigration0063_invoiceExtractCostReclassify,
  runMigration0064_alwaysLlmHaikuCosts,
  runMigration0065_pr86LeakyCapsCleanup,
  runMigration0066_ensureEligibilityColumnAndReconcile,
  runMigration0067_costClassTaxonomy,
  runMigration0068_seedDeDkSkCostClass,
  runMigration0069_reconcileEligibilityFromCostClass,
  runMigration0070_capabilityBudgetCounters,
  runMigration0071_bulkClassifyFreeUnlimited,
  runMigration0072_classifyFreeQuotaHighConfidence,
  runMigration0073_classifyFreeUnlimitedMediumConfidence,
  runMigration0074_classifyAnthropicPaidPrepaid,
  runMigration0075_classifyFreeQuotaLowConfidence,
  runMigration0076_classifyNonAnthropicPaidPrepaid,
  runMigration0077_classifyFreeQuotaOverrides,
  runMigration0078_transactionsCapabilityIdCreatedAtIdx,
  runMigration0079_eeDirectors,
  runMigration0080_cyDirectors,
  runMigration0081_attribution,
  runMigration0082_reclassifyThrottledFreeUnlimited,
  runMigration0083_x402PayerHash,
  runMigration0084_danishQuotaHeadroom,
  runMigration0085_actorIdentity,
  runMigration0086_srcBasis,
  runMigration0087_unhideRedactedRows,
  runMigration0088_solutionGateCondition,
  runMigration0089_deactivateUsCourtSearch,
  runMigration0090_capabilityOutputContracts,
  runMigration0091_bolStaleValidationRules,
  runMigration0092_x402GrowthBundles,
  runMigration0093_fixtureRecaptureFailures,
  runMigration0094_clearChurnInvalidatedBaselines,
  // WP3: reservations table + non-negative balance constraint.
  runMigration0095_walletReservations,
  runMigration0096_x402SettlementIntents,
  runMigration0097_chainSequence,
  runMigration0098_perCustomerIdempotency,
  runMigration0099_noHalfQuarantine,
  runMigration0100_relistUrlToMarkdown,
  runMigration0101_capabilityInvocations,
  // WP11: account/trial/Stripe lifecycle authority tables.
  runMigration0102_accountLifecycleTables,
  // WP11 round 7: redacted content cannot be restored by a late write.
  runMigration0103_redactedContentStaysRedacted,
  runMigration0104_jobSchedule,
  runMigration0105_onboardingHookFailures,
  // Phase 4: execution receipts.
  runMigration0106_executionManifestSnapshots,
  runMigration0107_executionReceiptColumns,
  runMigration0108_receiptStateInvariants,
  // Phase 5: the epoch becomes structural -- every insert gets receipt state.
  runMigration0109_receiptEpoch,
  runMigration0110_receiptExecutionContext,
  runMigration0111_vendorControlTower,
  runMigration0112_promoteFreeApiEight,
  runMigration0113_releaseWronglyQuarantinedRefusalSuites,
  runMigration0114_releaseCorrectedDependencyHealthFixtures,
  runMigration0115_resyncCanadianCompanyDataDependencyHealth,
  runMigration0116_resyncSpanishCompanyDataDependencyHealth,
  runMigration0117_clearStandingCatalogueAlerts,
  runMigration0118_clearDanishFalseBreakerSuccess,
  runMigration0119_resyncGermanCompanyDataDependencyHealth,
  runMigration0120_declareFearGreedAttribution,
  runMigration0121_phase0CatalogueRepairs,
  runMigration0122_correctSanctionsSourceCopy,
  runMigration0123_catalogueCopy,
  runMigration0124_publicDescriptions,
  runMigration0125_apiKeys,
  runMigration0126_signupSource,
  runMigration0127_integrityHashIndex,
  runMigration0128_manifestTextHash,
  runMigration0129_transactionCost,
  runMigration0130_syncWalletHolds,
  runMigration0131_startupMigrationApplied,
  runMigration0132_dropSqsResidualSchema,
  runMigration0133_oauthConnector,
  runMigration0134_renameCapabilityHealthToSourceHealth,
  runMigration0135_batchOrders,
  runMigration0136_asyncJobFiles,
  runMigration0137_completeComplianceColumns,
  // 0139 needs 0138's trigger rule to change deletion_reason.
  runMigration0138_redactedRowDeletionReason,
  runMigration0139_redeleteCustomerDeletedRedactedRows,
  runMigration0140_deactivatePriceCompare,
  // After 0118, which still updates capability_health by name on a fresh database.
  runMigration0141_dropCapabilityHealthCompatView,
  runMigration0142_canadianPaidCallSuites,
  runMigration0143_publishDomainReputationText,
  runMigration0144_correctAiLabelAndDependencyAuditText,
  runMigration0145_vaspRoutingLatency,
  runMigration0146_polishCompanyDataAlgorithmic,
  runMigration0147_reconcileSerperRenewal,
  runMigration0148_deactivateEuTrademarkSearch,
  runMigration0149_publishDilisenseSourceText,
  runMigration0150_publishPepCheckLimitations,
  runMigration0151_correctSanctionsLimitations,
  runMigration0152_businessSummaryDeliveries,
  runMigration0153_withholdGdprFineLookup,
  runMigration0154_narrowWhoisSolutionCopy,
  runMigration0155_publishCzVatAndDomainReputationText,
  runMigration0156_narrowSolutionComplianceCoverage,
  runMigration0157_delistTestSolution,
  runMigration0158_autoTopupSettings,
  runMigration0159_correctPepCheckAccuracyLimitation,
  runMigration0160_publishScreeningSchemas,
  runMigration0161_dropCompanyNamePepSteps,
  runMigration0162_kybOfficerPepScreen,
  runMigration0163_descriptionsOneTruth,
  runMigration0164_x402IntentChainCheck,
  runMigration0166_aiSpendDaily,
  runMigration0167_narrowDataSourceLabels,
  runMigration0168_deactivateVendorTermsTools,
  runMigration0169_publishComplianceTexts,
  runMigration0170_listCobaltWhenKeyed,
  runMigration0171_repairBrokenBundles,
  runMigration0172_dpaTestSuitesRefresh,
  runMigration0175_paidMonitors,
  runMigration0176_x402EnableWebDevTools,
  runMigration0177_websiteLaunchCheckAndKeywordBatch,
  runMigration0178_relistCobalt,
  runMigration0179_gazetteKnownAnswerWindow,
  runMigration0180_undoStaleDateRewrites,
  runMigration0181_pauseVendorTermsTools,
  runMigration0182_relistHolidayTools,
  runMigration0183_narrowEmailAuditCopy,
  runMigration0188_frInsolvencyStepUsCopy,
  runMigration0189_pauseCryptoDataTools,
  runMigration0190_freeRegistryScheduledTests,
  runMigration0191_listUsMedicalDeviceCheck,
  runMigration0193_repricePepCheck,
  runMigration0194_repriceOfficerPepScreen,
  runMigration0195_recallSearchReadsACopy,
  runMigration0197_pauseSwedishBundles,
  runMigration0201_pauseShippingCostEstimate,
  runMigration0205_hrScreenNameGate,
  runMigration0206_hongKongRowForOnboarding,
  runMigration0209_fdaSafetySearchPersonalData,
  runMigration0210_personalDataLabels,
  runMigration0212_listUsOpenFdaTools,
  runMigration0213_listSearchAndRead,
  runMigration0216_repriceNineTools,
  runMigration0217_riskNarrativeInputLimit,
  runMigration0218_mailCheck,
  runMigration0219_startupToolCounts,
  runMigration0222_checkLists,
  runMigration0225_clearNotKeptAnswers,
  runMigration0226_usBankCheckTextNumber,
  runMigration0227_sourceCopies,
  runMigration0228_retireWeekLongListings,
  runMigration0230_pauseHackerNewsSearch,
  runMigration0231_narrowWhoisEndingsCopy,
  runMigration0232_relistBrazilianCompanyData,
  runMigration0233_diligenceRegisterCountry,
  runMigration0234_invoiceExtractTestInvoice,
];

/**
 * Run every registered migration block, in order. Throws on first
 * failure — the caller in index.ts has the catch that exits the
 * process with a fatal log. Don't catch internally; missing schema
 * is not something the API can run with.
 *
 * A block whose run policy is "once" is skipped once its ledger hash is
 * recorded as applied (see startup-migrations/applied.ts); `force` runs
 * every block regardless, which the admin endpoint uses.
 *
 * Returns the per-block summary so callers (the admin endpoint) can
 * surface it as an HTTP response. Boot in index.ts does not read it; what
 * matters there is that every failure throws, including failing to take the
 * advisory lock within the wait (StartupFatalError). The wait is 60 s for the
 * admin endpoint; boot passes `lockWaitMs` so the lock is polled for what is
 * left of the startup DB retry budget (10 minutes), because exiting early
 * would hand the stuck lock to Railway's restart loop, which gives up after
 * 10 restarts (about 11 minutes) and leaves the service crashed.
 */
// Fixed signed bigint key reserved for the startup runner (ASCII STRALE).
// String binding avoids JS precision loss for 64-bit advisory-lock keys.
const STARTUP_MIGRATIONS_LOCK_KEY = "91621622369349";
const STARTUP_MIGRATIONS_LOCK_WAIT_MS = 60_000;

export async function runStartupMigrations(
  options: { force?: boolean; lockWaitMs?: number } = {},
): Promise<BlockResult[]> {
  const startedAt = Date.now();
  const lockWaitMs = options.lockWaitMs ?? STARTUP_MIGRATIONS_LOCK_WAIT_MS;
  const db = getDb();
  const results: BlockResult[] = [];
  // A separate one-session client prevents pool starvation: blocks 0125,
  // 0127 and 0130 reserve their own main-pool connections for CONCURRENTLY.
  // Never run those blocks on this session or inside a transaction.
  const lockClient = postgres(process.env.DATABASE_URL!, {
    max: 1,
    connect_timeout: 5,
    connection: { statement_timeout: 5_000 },
    // The blocks below are idempotent DDL, so every boot emits a burst of
    // "already exists, skipping" notices. Without this handler postgres-js
    // prints each to the console as a raw multi-line object, which is what
    // crossed Railway's 500-logs/sec-per-replica limit and made it drop real
    // lines (2026-10-30). These two runner-owned clients are the ones that
    // emit them — getDb()'s pool barely does, so handling it only there
    // changed nothing.
    onnotice: handlePgNotice,
  });
  let connection: Awaited<ReturnType<Sql["reserve"]>> | undefined;
  let acquired = false;
  let blockClient: Sql | undefined;
  try {
    connection = await lockClient.reserve();
    const deadline = Date.now() + lockWaitMs;
    // Always one attempt, even with a wait of 0.
    do {
      const rows = await connection.unsafe<{ acquired: boolean }[]>(
        "SELECT pg_try_advisory_lock($1::bigint) AS acquired",
        [STARTUP_MIGRATIONS_LOCK_KEY],
      );
      if (rows[0]?.acquired) {
        acquired = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    } while (Date.now() < deadline);
    if (!acquired) {
      log.warn({ label: "startup-migrations-lock-timeout", wait_ms: Date.now() - startedAt },
        "startup-migrations-lock-timeout");
      // Refuse to carry on un-migrated. The old behaviour returned a "skipped"
      // result that boot ignored, so a process whose migrations never ran
      // went on to serve traffic (validateSchema checks columns, tables and
      // plain indexes only, not seed rows, constraints or backfills). Boot
      // polls for the whole startup retry budget before giving up, so a
      // half-open session that still holds the lock gets time to clear
      // without burning Railway's restart allowance. Throwing StartupFatalError
      // aborts boot through main().catch, which alerts and exits.
      throw new StartupFatalError(
        `Startup migrations did not run: the advisory lock stayed held for ${Date.now() - startedAt} ms. ` +
          "Another process (an overlapping boot or a stuck migration session) holds it.",
        "Another copy of the API, or a stuck migration session, is holding the migration lock, so this " +
          "copy refused to start rather than serve an un-migrated database. Check the Railway deploy logs " +
          "for a second deployment that is still starting, and wait for it to finish or stop it. If nothing " +
          "else is starting, a half-open database session is holding the lock: find it with " +
          "SELECT pid, state, query_start FROM pg_stat_activity WHERE pid IN (SELECT pid FROM pg_locks " +
          "WHERE locktype = 'advisory' AND granted), then end it with pg_terminate_backend(<pid>) and let " +
          "Railway restart the service.",
      );
    }
    log.info({ label: "startup-migrations-lock-acquired", wait_ms: Date.now() - startedAt },
      "startup-migrations-lock-acquired");
    log.info({ label: "startup-migrations-begin", block_count: BLOCKS.length }, "startup-migrations-begin");

    const pool = (db as typeof db & { $client: Sql }).$client;
    // A runner-owned pool can be closed if resetting a block session fails,
    // without recycling altered settings or closing the API's traffic pool.
    blockClient = postgres(process.env.DATABASE_URL!, {
      max: 1,
      connection: pool.options.connection,
      onnotice: handlePgNotice,
    });
    // Match getDb()'s transparent JSON/date codecs before executing compiled
    // SQL on reserved sessions (otherwise JSON strings are double-encoded).
    drizzle(blockClient);
    // Bounds how long contended DDL may wait in total; the whole boot has to fit
    // the healthcheck window, 300 s (apps/api/railway-config.md).
    const lockBudget = { remainingMs: 10_000 };
    // null until block 0131 has created the table: nothing is skipped, and
    // blocks that ran before it are recorded as soon as it exists.
    // STARTUP_MIGRATIONS_FORCE=1 is the recovery path when boot itself fails
    // (the admin endpoint needs a running API).
    const force = options.force === true || process.env.STARTUP_MIGRATIONS_FORCE === "1";
    if (force) log.warn({ label: "startup-migrations-force" }, "startup-migrations-force: every block runs");
    let applied = await readApplied(db);
    const unrecorded: LedgerRow[] = [];
    let skipped = 0;
    for (const block of BLOCKS) {
      const ledgerRow = LEDGER_BY_FUNCTION.get(block.name);
      const plan = planBlock(block.name, ledgerRow, applied?.get(block.name),
        BLOCK_RUN_POLICY[block.name]?.policy, force);
      if (plan.action === "skip") {
        skipped++;
        const result = { block: block.name, outcome: `skipped (applied; ledger ${plan.ledgerId} hash recorded)`, duration_ms: 0 };
        results.push(result);
        log.info({ label: "startup-migration-block", block: result.block, outcome: result.outcome,
          rows_affected: null, duration_ms: 0 }, `startup-migration-block ${result.block}`);
        continue;
      }
      const result = await runStartupMigrationBlock(block, pool, blockClient, lockBudget);
      results.push(result);
      if (ledgerRow) unrecorded.push(ledgerRow);
      else log.warn({ label: "startup-migration-unledgered", block: block.name }, "startup-migration-unledgered");
      if (applied === null && block === runMigration0131_startupMigrationApplied) applied = await readApplied(db);
      if (applied) {
        for (const row of unrecorded.splice(0)) {
          // Not fatal: an unrecorded block only runs again on the next boot.
          try {
            await recordApplied(db, row);
            applied.set(row.function, row.sha256);
          } catch (err) {
            log.error({ label: "startup-migration-record-failed", block: row.function,
              err: err instanceof Error ? err.message : String(err) }, "startup-migration-record-failed");
          }
        }
      }
      log.info(
        {
          label: "startup-migration-block",
          block: result.block,
          outcome: result.outcome,
          rows_affected: result.rows_affected ?? null,
          duration_ms: result.duration_ms,
        },
        `startup-migration-block ${result.block}`,
      );
    }

    log.info(
      {
        label: "startup-migrations-complete",
        block_count: results.length,
        skipped_count: skipped,
        total_duration_ms: Date.now() - startedAt,
        blocks: results.map((r) => ({
          block: r.block,
          outcome: r.outcome,
          rows_affected: r.rows_affected ?? null,
        })),
      },
      "startup-migrations-complete",
    );

    return results;
  } finally {
    try {
      if (acquired) {
        // A dead lock session already lost the lock; a failed unlock must not
        // turn a completed migration run into a boot failure.
        try {
          await connection!.unsafe("SELECT pg_advisory_unlock($1::bigint)", [STARTUP_MIGRATIONS_LOCK_KEY]);
        } catch (err) {
          const { log } = await import("./log.js");
          log.warn({ label: "startup-migrations-unlock-failed", err: err instanceof Error ? err.message : String(err) }, "advisory unlock failed; session is closed below");
        }
      }
    } finally {
      connection?.release();
      // Close the dedicated session even if unlock fails; a session-level
      // lock must never leak into a reusable pool after a failed migration.
      try { await blockClient?.end({ timeout: 0 }); }
      finally { await lockClient.end({ timeout: 5 }); }
    }
  }
}
