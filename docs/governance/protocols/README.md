# Mandatory rules

Each file holds the authoritative text of one rule. The reading map in `AGENTS.md` says which to
read before which task, and `REVIEW.md` turns them into review checks. Change a rule here, in a
reviewed pull request. A rule tied to a decision changes only with that decision.

- [`AUDIT_FOLLOWUP_TEST_COVERAGE.md`](AUDIT_FOLLOWUP_TEST_COVERAGE.md): Audit-Follow-up Test Coverage Protocol (DEC-20260504-A)
- [`BULK_OPERATION_DEPLOY.md`](BULK_OPERATION_DEPLOY.md): Bulk-Operation Deploy Protocol (DEC-20260504-B)
- [`CAPABILITIES_AND_QUALITY.md`](CAPABILITIES_AND_QUALITY.md): Capabilities & Quality
- [`CAPABILITY_ONBOARDING.md`](CAPABILITY_ONBOARDING.md): Capability Onboarding Protocol (DEC-20260320-B)
- [`CAPABILITY_ONBOARDING_PIPELINE.md`](CAPABILITY_ONBOARDING_PIPELINE.md): Adding New Capabilities (MANDATORY PIPELINE)
- [`CHEAP_EXTRAS_REGISTERS.md`](CHEAP_EXTRAS_REGISTERS.md): Cheap extras — env manifest, model registry, claims register (T14)
- [`CROSS_REPO_UPDATES.md`](CROSS_REPO_UPDATES.md): Cross-Repo Updates
- [`DEPLOY_MECHANISM_VERIFICATION.md`](DEPLOY_MECHANISM_VERIFICATION.md): Deploy Mechanism Verification Protocol (DEC-20260504-C)
- [`DESIGN_TOKENS.md`](DESIGN_TOKENS.md): Design tokens — where design values live
- [`DISTRIBUTION_PR_INTEGRITY.md`](DISTRIBUTION_PR_INTEGRITY.md): Distribution PR Integrity Protocol (DEC-20260422-A)
- [`DISTRIBUTION_PR_PREFLIGHT.md`](DISTRIBUTION_PR_PREFLIGHT.md): Distribution PR pre-flight checklist
- [`DRIFT_PREVENTION_SURFACES.md`](DRIFT_PREVENTION_SURFACES.md): Drift-prevention surfaces
- [`EVIDENCE_RECEIPTS_MIGRATION_LEDGER.md`](EVIDENCE_RECEIPTS_MIGRATION_LEDGER.md): Evidence receipts and the migration ledger (T15)
- [`MANIFEST_TEMPLATE.md`](MANIFEST_TEMPLATE.md): Capability manifest template
- [`NOTION_AND_SESSION_CLOSE.md`](NOTION_AND_SESSION_CLOSE.md): Notion and closing a session
- [`PROGRAM_REGISTER.md`](PROGRAM_REGISTER.md): Program register — where multi-batch work resumes
- [`REPORT_FILING.md`](REPORT_FILING.md): Report Filing Convention
- [`RESEARCH_AND_IDEAS.md`](RESEARCH_AND_IDEAS.md): Research and ideas — where each one lives
- [`REVIEW_TEMPLATE.md`](REVIEW_TEMPLATE.md): Strale Code Review — Finding Template
- [`SCORING_INTEGRITY_RETIRED.md`](SCORING_INTEGRITY_RETIRED.md): Scoring Integrity (retired with the SQS engine — DEC-20260503-B)
- [`SESSION_CONTRACT.md`](SESSION_CONTRACT.md): Session contract, both tools, every session
- [`SHARED_CHECKOUT_RULE.md`](SHARED_CHECKOUT_RULE.md): Shared-Checkout Rule (concurrency safety)
- [`SOURCE_RULES.md`](SOURCE_RULES.md): Source rules: what we may sell, and from whom (DEC-20261023-A, DEC-20270101-A, DEC-20270101-D)
- [`TEST_INFRASTRUCTURE_COST_PRINCIPLES.md`](TEST_INFRASTRUCTURE_COST_PRINCIPLES.md): Test Infrastructure Cost Principles (always enforce)
- [`WIRE_SHAPE_TRUST_ENDPOINTS.md`](WIRE_SHAPE_TRUST_ENDPOINTS.md): Wire-shape rule for /v1/public/ops/trust/* endpoints
- [`WORKTREE_NODE_MODULES_HAZARD.md`](WORKTREE_NODE_MODULES_HAZARD.md): Worktree node_modules Hazard

Production authority is defined in `docs/company/CHARTER.md` and
`apps/api/src/lib/production-authority.ts`, not here.
