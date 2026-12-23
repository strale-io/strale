/**
 * Frozen data for block 0177: the website-launch-check bundle row and its
 * eight steps, as apps/api/src/db/solution-catalogue.ts defined them on
 * 2026-12-22, in the column names of the solutions and solution_steps tables.
 * compliance_coverage is what buildComplianceCoverage (db/seed-solutions.ts)
 * gives for the entry, and display_order is the entry's index in SOLUTIONS,
 * as the seed would write them.
 *
 * Append-only like the block (the migration ledger hashes this file). A
 * later catalogue edit is a new block, never an edit here;
 * website-launch-check.test.ts fails while the two differ, so the edit
 * cannot drift silently.
 */
export const WEBSITE_LAUNCH_CHECK_ROW_0177 = {
  "slug": "website-launch-check",
  "name": "Website Launch Check",
  "description": "Is this site ready to launch? Uptime, redirects, robots.txt, sitemap, security headers, social preview, speed and accessibility in one call.",
  "long_description": "Checks first that the site answers at all; if it does not, the run stops there and is not charged. Then, in parallel: the redirect chain, robots.txt rules, the sitemap at /sitemap.xml, HTTP security headers, the social preview tags, page speed, and an automated accessibility scan. Each check returns its own result, so an agent can name the specific fix. A site with no sitemap at /sitemap.xml returns that one check as failed while the rest still answer.",
  "agent_description": "is my website ready to launch, pre-launch website check, site launch checklist, check robots sitemap headers speed accessibility, website go-live audit",
  "category": "data-research",
  "price_cents": 75,
  "component_sum_cents": 59,
  "value_tier": "data-lookup",
  "maintenance_level": "near-zero",
  "geography": "us-global",
  "input_schema": {
    "type": "object",
    "properties": {
      "url": {
        "type": "string",
        "description": "The site to check: a full URL, or a bare domain such as example.com (https:// is added)"
      }
    },
    "required": [
      "url"
    ]
  },
  "example_input": {
    "url": "https://strale.io"
  },
  "example_output": {
    "status": "up",
    "status_code": 200,
    "redirect_count": 0,
    "blocks_all_crawlers": false,
    "total_urls": 42,
    "grade": "B",
    "performance_score": 91,
    "score": 88
  },
  "target_audience": "Developers building site-launch, agency QA, or deploy-check agents",
  "marketing_name": "Website Launch Check",
  "transparency_tag": "algorithmic",
  "extends_with": [
    "page-seo-check",
    "seo-audit",
    "tech-stack-detect"
  ],
  "compliance_coverage": [
    {
      "framework": "Audit Trail",
      "reference": "Per-transaction record",
      "requirement": "Traceable execution records for every API call",
      "straleProvides": "Runs paid with an API key are recorded with their request time and each step's status and latency",
      "scope": "global",
      "geographyRelevance": "primary"
    },
    {
      "framework": "GDPR",
      "reference": "Article 30",
      "requirement": "Record of processing activities with data classifications",
      "straleProvides": "Provides a processing record with each step's source type and data source",
      "scope": "eu",
      "geographyRelevance": "supporting"
    },
    {
      "framework": "GDPR",
      "reference": "Articles 15/17",
      "requirement": "Data subject access and right to erasure",
      "straleProvides": "For API-key accounts, transaction data is accessible via API and deletable via DELETE endpoint",
      "scope": "eu",
      "geographyRelevance": "supporting"
    }
  ],
  "display_order": 47
} as const;

export const WEBSITE_LAUNCH_CHECK_STEPS_0177 = [
  {
    "capability_slug": "uptime-check",
    "step_order": 1,
    "can_parallel": false,
    "parallel_group": null,
    "input_map": {
      "url": "$input.url"
    },
    "gate_condition": {
      "field": "status",
      "equals": "down",
      "reason": "The site is not reachable, so nothing further could be checked. You were not charged."
    }
  },
  {
    "capability_slug": "redirect-trace",
    "step_order": 2,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
      "url": "$input.url"
    },
    "gate_condition": null
  },
  {
    "capability_slug": "robots-txt-parse",
    "step_order": 3,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
      "url": "$input.url"
    },
    "gate_condition": null
  },
  {
    "capability_slug": "sitemap-parse",
    "step_order": 4,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
      "url": "$input.url"
    },
    "gate_condition": null
  },
  {
    "capability_slug": "header-security-check",
    "step_order": 5,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
      "url": "$input.url"
    },
    "gate_condition": null
  },
  {
    "capability_slug": "og-image-check",
    "step_order": 6,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
      "url": "$input.url"
    },
    "gate_condition": null
  },
  {
    "capability_slug": "page-speed-test",
    "step_order": 7,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
      "url": "$input.url"
    },
    "gate_condition": null
  },
  {
    "capability_slug": "accessibility-audit",
    "step_order": 8,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
      "url": "$input.url"
    },
    "gate_condition": null
  }
] as const;
