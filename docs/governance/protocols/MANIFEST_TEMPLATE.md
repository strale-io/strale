---
status: active
authority_active: true
adopted_by: DEC-20261221-D
moved_from: "CLAUDE.md heading: Quick reference — manifest template:"
moved_at: 2026-12-21
---

# Capability manifest template

> **Authoritative text.** Moved verbatim from `CLAUDE.md` when the entrypoints were
> shortened (DEC-20261024-A step 3, DEC-20261221-D). Change it here; the reading map in
> `AGENTS.md` sends sessions to this file.

```yaml
slug: "example-capability"
name: "Example Capability"
description: "What it does (50-160 chars for SEO)"
category: "validation"
price_cents: 5
data_source: "Example API"
data_source_type: "api"  # api | scrape | computed | reference
transparency_tag: "algorithmic"  # algorithmic | ai_generated | mixed
freshness_category: "live-fetch"  # live-fetch | reference-data | computed

# Required by the onboarding gates (apps/api/src/lib/onboarding-gates.ts):
# input_schema and output_schema need type: object and properties, and
# maintenance_class must be one of free-stable-api, commercial-stable-api,
# pure-computation, scraping-stable-target, scraping-fragile-target,
# requires-domain-expertise.
input_schema:
  type: object
  required: [field_name]
  properties:
    field_name: { type: string, description: "What the input is" }
output_schema:
  type: object
  properties:
    output_field: { type: string }
maintenance_class: "pure-computation"

# Bucket C — GDPR Art. 22 classification (optional; default 'data_lookup').
# Set to 'screening_signal' for capabilities that produce matches/findings
# the customer uses to decide (e.g. sanctions-check). Set to
# 'risk_synthesis' for AI synthesis producing a recommendation
# (e.g. risk-narrative-generate). Surfaced in the audit body's gdpr block
# along with the dispute_endpoint URL. Validated at authoring time by
# validateCapabilityStructure (gate 15) against the canonical enum.
gdpr_art_22_classification: "data_lookup"  # data_lookup | screening_signal | risk_synthesis

test_fixtures:
  known_answer:
    input:
      field_name: "real_value"
    expected_fields:
      - { field: "output_field", operator: "not_null", reliability: "guaranteed" }
  health_check_input:
    field_name: "real_value"

# Only when output_schema.example is written by hand, with invented values (a tool
# that may not show a stored answer needs one). The website then says it is invented.
example_is_invented: true
# The call that belongs to that example, when the tests use a real company or person.
example_input:
  field_name: "the same invented name"

output_field_reliability:
  output_field: "guaranteed"
  optional_field: "common"
  rare_field: "rare"

limitations:
  - title: "Coverage limitation"
    text: "Description of the limitation"
    category: "coverage"
    severity: "info"
```
