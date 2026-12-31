// Generated 2026-12-24 from the bundles as the public API served them that day; frozen.
// "from" is what production holds, "to" is what block 0196 writes over it. Every "to" is the
// catalogue's definition of the same day (startup-migration-0196.pglite.test.ts compares them).

/** A step as block 0196 reads and writes it; keys are the solution_steps columns. */
export interface BundleStep0196 {
  capability_slug: string;
  step_order: number;
  can_parallel: boolean;
  parallel_group: number | null;
  input_map: Record<string, string>;
}
/** The solutions columns a repair may replace. */
export type BundleField0196 =
  | "description"
  | "long_description"
  | "agent_description"
  | "input_schema"
  | "example_input"
  | "example_output";
export interface BundleRepair0196 {
  slug: string;
  from: Partial<Record<BundleField0196, unknown>>;
  to: Partial<Record<BundleField0196, unknown>>;
  stepsFrom: readonly BundleStep0196[];
  stepsTo: readonly BundleStep0196[];
}

export const BUNDLE_REPAIRS_0196: readonly BundleRepair0196[] = [
 {
  "slug": "repo-health-check",
  "from": {
   "description": "Evaluate a public GitHub repo's health: activity analysis, dependency audit with CVE scanning, license compatibility check, and secret scan. Answers 'is this repo safe to depend on?'",
   "long_description": "Four checks on a GitHub repository: (1) Repository analysis checks stars, forks, issue response time, commit frequency, and documentation quality. (2) Dependency audit scans for known CVEs via OSV.dev and checks for outdated or deprecated packages. (3) License compatibility check verifies the repo's license works with your use case. (4) Secret scan checks the README and visible files for accidentally committed credentials. Returns a structured health report with specific risk flags.",
   "agent_description": "repo health check, GitHub repository audit, dependency scan, is this repo maintained, is this package safe, open source risk assessment",
   "input_schema": {
    "type": "object",
    "required": [
     "repo"
    ],
    "properties": {
     "repo": {
      "type": "string",
      "description": "GitHub repo (owner/name format, e.g. 'facebook/react')"
     },
     "use_case": {
      "enum": [
       "commercial",
       "open-source",
       "saas",
       "internal"
      ],
      "type": "string",
      "description": "How you'll use this dependency (for license check)"
     }
    }
   },
   "example_output": {
    "secret_scan": {
     "secrets_found": 0
    },
    "license_check": {
     "license": "MIT",
     "compatible": true
    },
    "repo_analysis": {
     "stars": 65000,
     "health_score": 85
    },
    "dependency_audit": {
     "outdated": 3,
     "vulnerable": 0
    }
   }
  },
  "to": {
   "description": "Check a public GitHub repository: activity and maintenance analysis, known vulnerabilities in the dependencies its root package.json or requirements.txt declares, license compatibility with your use, and a scan of its README for leaked secrets.",
   "long_description": "Four checks on a public GitHub repository: (1) Repository analysis: stars, forks, open issues, recent commits, contributors and documentation, with an AI-written maintenance assessment. (2) Dependency audit: known vulnerabilities (OSV.dev) and outdated packages among the first 50 dependencies declared in the root package.json, or in the root requirements.txt when there is no package.json or it declares none; skipped when neither declares any, or when that file is larger than 256 KB. (3) License check: whether the license GitHub reports for the repository fits your use case. (4) Secret scan of the README text only; the rest of the code is not scanned.",
   "agent_description": "repo health check, GitHub repository audit, dependency scan, is this repo maintained, known vulnerabilities in a repo's dependencies, open source risk assessment",
   "input_schema": {
    "type": "object",
    "required": [
     "repo"
    ],
    "properties": {
     "repo": {
      "type": "string",
      "description": "Public GitHub repository, as owner/name (e.g. 'facebook/react') or its github.com URL"
     },
     "use_case": {
      "enum": [
       "commercial",
       "open-source",
       "saas",
       "internal"
      ],
      "type": "string",
      "description": "How you'll use this dependency (for license check)"
     }
    }
   },
   "example_output": {
    "github-repo-analyze": {
     "repo": "expressjs/express",
     "stars": 65000,
     "license": "MIT",
     "activity_level": "active",
     "maintenance_health_score": 85,
     "files": {
      "readme": "read",
      "package_json": "read",
      "requirements_txt": "not_checked"
     }
    },
    "dependency-audit": {
     "ecosystem": "npm",
     "outdated_count": 3,
     "vulnerable_count": 0,
     "declared_dependencies": 44,
     "audited_dependencies": 44
    },
    "license-compatibility-check": {
     "compatible": true,
     "use_case": "commercial",
     "conflicts": []
    },
    "secret-scan": {
     "clean": true,
     "total_findings": 0
    }
   }
  },
  "stepsFrom": [
   {
    "capability_slug": "github-repo-analyze",
    "step_order": 1,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "repo": "$input.repo"
    }
   },
   {
    "capability_slug": "dependency-audit",
    "step_order": 2,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "package_json": "$steps[0].package_json"
    }
   },
   {
    "capability_slug": "license-compatibility-check",
    "step_order": 3,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "licenses": "$steps[0].license",
     "use_case": "$input.use_case"
    }
   },
   {
    "capability_slug": "secret-scan",
    "step_order": 4,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "content": "$steps[0].readme"
    }
   }
  ],
  "stepsTo": [
   {
    "capability_slug": "github-repo-analyze",
    "step_order": 1,
    "can_parallel": false,
    "parallel_group": null,
    "input_map": {
     "url": "$input.repo",
     "include_files": "true"
    }
   },
   {
    "capability_slug": "dependency-audit",
    "step_order": 2,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "package_json": "$steps[0].package_json",
     "requirements_txt": "$steps[0].requirements_txt"
    }
   },
   {
    "capability_slug": "license-compatibility-check",
    "step_order": 3,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "licenses": "$steps[0].licenses",
     "use_case": "$input.use_case"
    }
   },
   {
    "capability_slug": "secret-scan",
    "step_order": 4,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "text": "$steps[0].readme"
    }
   }
  ]
 },
 {
  "slug": "pre-merge-check",
  "from": {
   "description": "Automated pre-merge code review: diff analysis for bugs and security issues, secret scanning, dependency vulnerability check, license compatibility verification, and GitHub Actions workflow security audit. One call before every merge.",
   "long_description": "Runs five checks on a PR before merge: (1) AI-powered diff review flags bugs, security issues, missing error handling, test gaps, and hardcoded values. (2) Secret scanner detects leaked API keys, tokens, and credentials in the diff. (3) Dependency audit checks for known CVEs in changed lockfiles. (4) License compatibility verifier catches conflicts before they ship. (5) Workflow security audit checks GitHub Actions YAML for unpinned actions, overly broad permissions, secret exposure, and dangerous triggers like pull_request_target. Returns a structured report with severity-ranked findings and an approval recommendation.",
   "input_schema": {
    "type": "object",
    "required": [
     "diff"
    ],
    "properties": {
     "diff": {
      "type": "string",
      "description": "Unified diff text (output of `git diff`)"
     },
     "context": {
      "type": "string",
      "description": "Optional project context (e.g. 'TypeScript API, Hono framework')"
     },
     "lockfile": {
      "type": "string",
      "description": "Optional package-lock.json or requirements.txt for dependency audit"
     },
     "workflow_yaml": {
      "type": "string",
      "description": "Optional GitHub Actions workflow YAML for supply chain security audit"
     }
    }
   },
   "example_input": {
    "diff": "diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -10,6 +10,9 @@\n app.get(\"/health\", (c) => c.json({ ok: true }));\n+app.get(\"/admin/users\", (c) => {\n+  const users = db.query(\"SELECT * FROM users\");\n+  return c.json(users);\n+});"
   },
   "example_output": {
    "diff_review": {
     "issues": [
      {
       "category": "security",
       "severity": "high",
       "description": "Unauthenticated admin endpoint"
      }
     ],
     "risk_level": "high",
     "approval_recommendation": "request_changes"
    },
    "secret_scan": {
     "findings": [],
     "secrets_found": 0
    },
    "license_check": {
     "conflicts": [],
     "compatible": true
    },
    "dependency_audit": {
     "vulnerabilities": 0
    }
   }
  },
  "to": {
   "description": "Checks on a pull request before merge: an AI review of the diff for bugs and security issues and a secret scan of the diff. When you send the files, also a dependency vulnerability check, a license compatibility check and a GitHub Actions workflow security audit.",
   "long_description": "Up to five checks on a change before merge. Always, from the diff: (1) an AI review of its first 12,000 characters that flags bugs, security issues, missing error handling, test gaps and hardcoded values, with an approval recommendation; (2) a secret scan for leaked API keys, tokens and credentials. Only when you send the input it needs: (3) package_json or requirements_txt: known vulnerabilities and outdated packages among the first 50 declared dependencies; (4) licenses: whether they are compatible with each other and with your use case; (5) workflow_yaml: unpinned actions, overly broad permissions, secret exposure and dangerous triggers like pull_request_target. A check whose input is missing is skipped, and the answer says so.",
   "input_schema": {
    "type": "object",
    "required": [
     "diff"
    ],
    "properties": {
     "diff": {
      "type": "string",
      "description": "Unified diff text (output of `git diff`)"
     },
     "context": {
      "type": "string",
      "description": "Optional project context (e.g. 'TypeScript API, Hono framework')"
     },
     "package_json": {
      "type": "string",
      "description": "Optional contents of package.json, for the dependency audit"
     },
     "requirements_txt": {
      "type": "string",
      "description": "Optional contents of requirements.txt, for the dependency audit; not used when package_json is sent"
     },
     "licenses": {
      "type": "array",
      "items": {
       "type": "string"
      },
      "description": "Optional list of the licenses to check, by their standard short names (e.g. ['MIT', 'Apache-2.0'])"
     },
     "use_case": {
      "type": "string",
      "enum": [
       "commercial",
       "open-source",
       "saas",
       "internal"
      ],
      "description": "How the software will be used; read only together with licenses"
     },
     "workflow_yaml": {
      "type": "string",
      "description": "Optional GitHub Actions workflow YAML for supply chain security audit"
     }
    }
   },
   "example_input": {
    "diff": "diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -10,6 +10,9 @@\n app.get(\"/health\", (c) => c.json({ ok: true }));\n+app.get(\"/admin/users\", (c) => {\n+  const users = db.query(\"SELECT * FROM users\");\n+  return c.json(users);\n+});",
    "package_json": "{\"name\":\"my-api\",\"dependencies\":{\"express\":\"4.18.2\"}}",
    "licenses": [
     "MIT",
     "Apache-2.0"
    ],
    "use_case": "commercial",
    "workflow_yaml": "name: ci\non: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm test\n"
   },
   "example_output": {
    "diff-review": {
     "risk_level": "high",
     "issues": [
      {
       "category": "security",
       "severity": "high",
       "description": "Unauthenticated admin endpoint"
      }
     ],
     "approval_recommendation": "request_changes"
    },
    "secret-scan": {
     "clean": true,
     "total_findings": 0
    },
    "dependency-audit": {
     "ecosystem": "npm",
     "total_dependencies": 1,
     "vulnerable_count": 1,
     "outdated_count": 1
    },
    "license-compatibility-check": {
     "compatible": true,
     "use_case": "commercial",
     "conflicts": []
    },
    "workflow-security-audit": {
     "risk_level": "medium",
     "findings_count": 2
    }
   }
  },
  "stepsFrom": [
   {
    "capability_slug": "diff-review",
    "step_order": 1,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "diff": "$input.diff",
     "context": "$input.context"
    }
   },
   {
    "capability_slug": "secret-scan",
    "step_order": 2,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "content": "$input.diff"
    }
   },
   {
    "capability_slug": "dependency-audit",
    "step_order": 3,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "code": "$input.diff",
     "lockfile": "$input.lockfile"
    }
   },
   {
    "capability_slug": "license-compatibility-check",
    "step_order": 4,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "code": "$input.diff"
    }
   },
   {
    "capability_slug": "workflow-security-audit",
    "step_order": 5,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "workflow": "$input.workflow_yaml"
    }
   }
  ],
  "stepsTo": [
   {
    "capability_slug": "diff-review",
    "step_order": 1,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "diff": "$input.diff",
     "context": "$input.context"
    }
   },
   {
    "capability_slug": "secret-scan",
    "step_order": 2,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "text": "$input.diff"
    }
   },
   {
    "capability_slug": "dependency-audit",
    "step_order": 3,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "package_json": "$input.package_json",
     "requirements_txt": "$input.requirements_txt"
    }
   },
   {
    "capability_slug": "license-compatibility-check",
    "step_order": 4,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "licenses": "$input.licenses",
     "use_case": "$input.use_case"
    }
   },
   {
    "capability_slug": "workflow-security-audit",
    "step_order": 5,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "workflow": "$input.workflow_yaml"
    }
   }
  ]
 },
 {
  "slug": "api-quality-check",
  "from": {
   "description": "Validate an OpenAPI spec, generate missing documentation, and produce test cases. Answers 'is my API spec production-ready?'",
   "long_description": "Three checks on an OpenAPI specification: (1) Structural validation catches missing required fields, broken references, and invalid schemas. (2) Documentation generator fills gaps with human-readable endpoint descriptions. (3) Test case generator produces request/response examples for each endpoint. Returns a complete quality report with specific issues and auto-generated improvements.",
   "agent_description": "API quality check, OpenAPI validation, API documentation, API test generation, swagger validate, API spec review",
   "input_schema": {
    "type": "object",
    "required": [
     "spec"
    ],
    "properties": {
     "spec": {
      "type": "string",
      "description": "OpenAPI spec (JSON or YAML string)"
     }
    }
   },
   "example_input": {
    "spec": "{\"openapi\":\"3.0.0\",\"info\":{\"title\":\"My API\",\"version\":\"1.0\"},\"paths\":{\"/users\":{\"get\":{\"summary\":\"List users\"}}}}"
   },
   "example_output": {
    "test_cases": {
     "total": 3
    },
    "validation": {
     "valid": true,
     "issues": []
    },
    "documentation": {
     "endpoints_documented": 1
    }
   }
  },
  "to": {
   "description": "Check an OpenAPI spec for missing required parts, write documentation for it with AI (specs of up to 10,000 characters) and, when you describe an endpoint, write test cases for that endpoint.",
   "long_description": "Up to three checks on an OpenAPI specification in JSON or YAML: (1) Validation: errors for a missing version, info or title and, in OpenAPI 3, for missing paths (a 3.1 spec may hold components or webhooks instead); warnings for each operation without responses, an operationId, or a summary or description and, in OpenAPI 3, for a missing servers list. (2) Documentation written by AI, for a spec of up to 10,000 characters; for a longer one the answer says that this check did not run. (3) Test cases written by AI for the endpoint you describe in endpoint_description, in up to 4,000 characters: the happy path, edge cases, boundaries and errors; skipped when you send no description.",
   "agent_description": "API quality check, OpenAPI validation, API documentation, API test cases for an endpoint, swagger validate, API spec review",
   "input_schema": {
    "type": "object",
    "required": [
     "spec"
    ],
    "properties": {
     "spec": {
      "type": "string",
      "description": "OpenAPI spec (JSON or YAML string)"
     },
     "endpoint_description": {
      "type": "string",
      "description": "Optional. One endpoint to write test cases for, in plain words or as its signature (e.g. 'GET /users?limit={1-100} returns a list of users, 400 when limit is out of range')"
     }
    }
   },
   "example_input": {
    "spec": "{\"openapi\":\"3.0.0\",\"info\":{\"title\":\"My API\",\"version\":\"1.0\"},\"paths\":{\"/users\":{\"get\":{\"summary\":\"List users\"}}}}",
    "endpoint_description": "GET /users?limit={1-100} returns a list of users, 400 when limit is out of range"
   },
   "example_output": {
    "openapi-validate": {
     "valid": true,
     "errors": [],
     "warning_count": 3,
     "endpoint_count": 1
    },
    "api-docs-generate": {
     "markdown": "# My API ...",
     "total_endpoints": 1
    },
    "test-case-generate": {
     "total_cases": 4,
     "test_cases": [
      {
       "name": "limit below the minimum",
       "category": "boundary"
      }
     ]
    }
   }
  },
  "stepsFrom": [
   {
    "capability_slug": "openapi-validate",
    "step_order": 1,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "spec": "$input.spec"
    }
   },
   {
    "capability_slug": "api-docs-generate",
    "step_order": 2,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "spec": "$input.spec"
    }
   },
   {
    "capability_slug": "test-case-generate",
    "step_order": 3,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "code": "$input.spec",
     "language": "openapi"
    }
   }
  ],
  "stepsTo": [
   {
    "capability_slug": "openapi-validate",
    "step_order": 1,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "spec": "$input.spec"
    }
   },
   {
    "capability_slug": "api-docs-generate",
    "step_order": 2,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "openapi_spec": "$input.spec"
    }
   },
   {
    "capability_slug": "test-case-generate",
    "step_order": 3,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "function_description": "$input.endpoint_description"
    }
   }
  ]
 },
 {
  "slug": "invoice-verify-sg",
  "from": {},
  "to": {},
  "stepsFrom": [
   {
    "capability_slug": "singapore-company-data",
    "step_order": 1,
    "can_parallel": false,
    "parallel_group": null,
    "input_map": {
     "company_name": "$input.company_name"
    }
   },
   {
    "capability_slug": "iban-validate",
    "step_order": 2,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "iban": "$input.iban"
    }
   },
   {
    "capability_slug": "bank-bic-lookup",
    "step_order": 3,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "bic": "$input.bic"
    }
   },
   {
    "capability_slug": "sanctions-check",
    "step_order": 4,
    "can_parallel": true,
    "parallel_group": 2,
    "input_map": {
     "name": "$steps[0].company_name"
    }
   },
   {
    "capability_slug": "adverse-media-check",
    "step_order": 5,
    "can_parallel": true,
    "parallel_group": 2,
    "input_map": {
     "entity_name": "$steps[0].company_name"
    }
   },
   {
    "capability_slug": "invoice-validate",
    "step_order": 6,
    "can_parallel": true,
    "parallel_group": 2,
    "input_map": {
     "invoice_data": "$input.invoice_data"
    }
   },
   {
    "capability_slug": "domain-reputation",
    "step_order": 7,
    "can_parallel": true,
    "parallel_group": 3,
    "input_map": {
     "domain": "$input.sender_domain"
    }
   },
   {
    "capability_slug": "whois-lookup",
    "step_order": 8,
    "can_parallel": true,
    "parallel_group": 3,
    "input_map": {
     "domain": "$input.sender_domain"
    }
   },
   {
    "capability_slug": "email-validate",
    "step_order": 9,
    "can_parallel": true,
    "parallel_group": 3,
    "input_map": {
     "email": "$input.sender_email"
    }
   },
   {
    "capability_slug": "dns-lookup",
    "step_order": 10,
    "can_parallel": true,
    "parallel_group": 3,
    "input_map": {
     "domain": "$input.sender_domain"
    }
   },
   {
    "capability_slug": "redirect-trace",
    "step_order": 11,
    "can_parallel": true,
    "parallel_group": 3,
    "input_map": {
     "url": "$input.sender_url"
    }
   },
   {
    "capability_slug": "risk-narrative-generate",
    "step_order": 12,
    "can_parallel": false,
    "parallel_group": null,
    "input_map": {
     "context": "invoice_fraud",
     "check_results": "$all_results"
    }
   }
  ],
  "stepsTo": [
   {
    "capability_slug": "singapore-company-data",
    "step_order": 1,
    "can_parallel": false,
    "parallel_group": null,
    "input_map": {
     "company_name": "$input.company_name"
    }
   },
   {
    "capability_slug": "iban-validate",
    "step_order": 2,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "iban": "$input.iban"
    }
   },
   {
    "capability_slug": "bank-bic-lookup",
    "step_order": 3,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "bic": "$input.bic"
    }
   },
   {
    "capability_slug": "sanctions-check",
    "step_order": 4,
    "can_parallel": true,
    "parallel_group": 2,
    "input_map": {
     "name": "$steps[0].company_name"
    }
   },
   {
    "capability_slug": "adverse-media-check",
    "step_order": 5,
    "can_parallel": true,
    "parallel_group": 2,
    "input_map": {
     "entity_name": "$steps[0].company_name"
    }
   },
   {
    "capability_slug": "invoice-validate",
    "step_order": 6,
    "can_parallel": true,
    "parallel_group": 2,
    "input_map": {
     "invoice": "$input.invoice_data"
    }
   },
   {
    "capability_slug": "domain-reputation",
    "step_order": 7,
    "can_parallel": true,
    "parallel_group": 3,
    "input_map": {
     "domain": "$input.sender_domain"
    }
   },
   {
    "capability_slug": "whois-lookup",
    "step_order": 8,
    "can_parallel": true,
    "parallel_group": 3,
    "input_map": {
     "domain": "$input.sender_domain"
    }
   },
   {
    "capability_slug": "email-validate",
    "step_order": 9,
    "can_parallel": true,
    "parallel_group": 3,
    "input_map": {
     "email": "$input.sender_email"
    }
   },
   {
    "capability_slug": "dns-lookup",
    "step_order": 10,
    "can_parallel": true,
    "parallel_group": 3,
    "input_map": {
     "domain": "$input.sender_domain"
    }
   },
   {
    "capability_slug": "redirect-trace",
    "step_order": 11,
    "can_parallel": true,
    "parallel_group": 3,
    "input_map": {
     "url": "$input.sender_url"
    }
   },
   {
    "capability_slug": "risk-narrative-generate",
    "step_order": 12,
    "can_parallel": false,
    "parallel_group": null,
    "input_map": {
     "context": "invoice_fraud",
     "check_results": "$all_results"
    }
   }
  ]
 },
 {
  "slug": "invoice-process",
  "from": {
   "input_schema": {
    "type": "object",
    "required": [
     "url"
    ],
    "properties": {
     "url": {
      "type": "string",
      "description": "URL of the invoice image or PDF to extract"
     },
     "target_currency": {
      "type": "string",
      "description": "Convert amounts to this currency (optional)"
     }
    }
   }
  },
  "to": {
   "input_schema": {
    "type": "object",
    "required": [
     "url"
    ],
    "properties": {
     "url": {
      "type": "string",
      "description": "URL of the invoice image or PDF to extract"
     },
     "target_currency": {
      "type": "string",
      "default": "EUR",
      "description": "Convert the total to this currency (3-letter code). Optional; EUR when left out."
     }
    }
   }
  },
  "stepsFrom": [
   {
    "capability_slug": "invoice-extract",
    "step_order": 1,
    "can_parallel": false,
    "parallel_group": null,
    "input_map": {
     "url": "$input.url"
    }
   },
   {
    "capability_slug": "vat-validate",
    "step_order": 2,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "vat_number": "$steps[0].vendor_vat"
    }
   },
   {
    "capability_slug": "iban-validate",
    "step_order": 3,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "iban": "$steps[0].iban"
    }
   },
   {
    "capability_slug": "currency-convert",
    "step_order": 4,
    "can_parallel": false,
    "parallel_group": null,
    "input_map": {
     "to": "$input.target_currency",
     "from": "$steps[0].currency",
     "amount": "$steps[0].total_amount"
    }
   }
  ],
  "stepsTo": [
   {
    "capability_slug": "invoice-extract",
    "step_order": 1,
    "can_parallel": false,
    "parallel_group": null,
    "input_map": {
     "url": "$input.url"
    }
   },
   {
    "capability_slug": "vat-validate",
    "step_order": 2,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "vat_number": "$steps[0].vendor_vat"
    }
   },
   {
    "capability_slug": "iban-validate",
    "step_order": 3,
    "can_parallel": true,
    "parallel_group": 1,
    "input_map": {
     "iban": "$steps[0].iban"
    }
   },
   {
    "capability_slug": "currency-convert",
    "step_order": 4,
    "can_parallel": false,
    "parallel_group": null,
    "input_map": {
     "to": "$input.target_currency",
     "from": "$steps[0].currency",
     "amount": "$steps[0].total_amount"
    }
   }
  ]
 }
];

/** The description of the vat_number input, in bundles where it promised a number the register does not return. */
export const VAT_INPUT_TEXTS_0196: readonly { slug: string; from: string; to: string }[] = [
 {
  "slug": "kyb-essentials-at",
  "from": "EU VAT number with country prefix (e.g. ATU14189108). Optional — used for VIES validation when the registry lookup does not return one (e.g. AT, SK); auto-derived from registry data where possible.",
  "to": "VAT number with its AT prefix. Optional. The company register does not return one, so the VAT check runs only when you send it."
 },
 {
  "slug": "kyb-essentials-de",
  "from": "EU VAT number with country prefix (e.g. ATU14189108). Optional — used for VIES validation when the registry lookup does not return one (e.g. AT, SK); auto-derived from registry data where possible.",
  "to": "VAT number with its DE prefix. Optional. The company register does not return one, so the VAT check runs only when you send it."
 },
 {
  "slug": "kyb-essentials-ie",
  "from": "EU VAT number with country prefix (e.g. ATU14189108). Optional — used for VIES validation when the registry lookup does not return one (e.g. AT, SK); auto-derived from registry data where possible.",
  "to": "VAT number with its IE prefix. Optional. The company register does not return one, so the VAT check runs only when you send it."
 },
 {
  "slug": "kyb-essentials-ch",
  "from": "EU VAT number with country prefix (e.g. ATU14189108). Optional — used for VIES validation when the registry lookup does not return one (e.g. AT, SK); auto-derived from registry data where possible.",
  "to": "VAT number with its CHE prefix. Optional. The company register does not return one, so the VAT check runs only when you send it."
 },
 {
  "slug": "kyb-essentials-uk",
  "from": "EU VAT number with country prefix (e.g. ATU14189108). Optional — used for VIES validation when the registry lookup does not return one (e.g. AT, SK); auto-derived from registry data where possible.",
  "to": "UK VAT numbers (GB) cannot be checked at present, so leave this out. If you send one, the VAT check returns an error and the other checks still run."
 },
 {
  "slug": "kyb-essentials-sg",
  "from": "EU VAT number with country prefix. Auto-derived from registry data when possible.",
  "to": "Not used: this bundle has no VAT check."
 },
 {
  "slug": "kyb-complete-at",
  "from": "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible.",
  "to": "VAT number with its AT prefix. Optional. The company register does not return one, so the VAT check runs only when you send it."
 },
 {
  "slug": "kyb-complete-de",
  "from": "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible.",
  "to": "VAT number with its DE prefix. Optional. The company register does not return one, so the VAT check runs only when you send it."
 },
 {
  "slug": "kyb-complete-ie",
  "from": "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible.",
  "to": "VAT number with its IE prefix. Optional. The company register does not return one, so the VAT check runs only when you send it."
 },
 {
  "slug": "kyb-complete-ch",
  "from": "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible.",
  "to": "VAT number with its CHE prefix. Optional. The company register does not return one, so the VAT check runs only when you send it."
 },
 {
  "slug": "kyb-complete-uk",
  "from": "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible.",
  "to": "UK VAT numbers (GB) cannot be checked at present, so leave this out. If you send one, the VAT check returns an error and the other checks still run."
 },
 {
  "slug": "kyb-complete-us",
  "from": "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible.",
  "to": "Not used: this bundle has no VAT check."
 },
 {
  "slug": "kyb-complete-ca",
  "from": "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible.",
  "to": "Not used: this bundle has no VAT check."
 },
 {
  "slug": "kyb-complete-au",
  "from": "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible.",
  "to": "Not used: this bundle has no VAT check."
 },
 {
  "slug": "kyb-complete-sg",
  "from": "EU VAT number with country prefix. Auto-derived from registry data when possible.",
  "to": "Not used: this bundle has no VAT check."
 }
];
