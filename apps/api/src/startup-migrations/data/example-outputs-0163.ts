// Real-looking example outputs for nine AI-analysis capabilities whose stored
// `output_schema.example` was a failure. Each one had been captured by the
// test runner from the health-check input `test_value`, so the catalogue
// showed buyers things like "'test' is not a valid SQL statement".
//
// These are illustrations of a successful answer, written from each
// executor's own output contract (the JSON the prompt asks for), not captured
// from a live paid call. The manifests carry the same objects (see the test in
// startup-migration-0163.test.ts, which keeps the two in step).

export const EXAMPLE_OUTPUTS_0163: Record<string, Record<string, unknown>> = {
  "contract-extract": {
    parties: [
      { name: "Nordlys Software AB", role: "Provider" },
      { name: "Harbour Retail Ltd", role: "Client" },
    ],
    summary:
      "Twelve-month software subscription agreement. Nordlys Software provides a hosted inventory platform to Harbour Retail for a fixed monthly fee, with automatic renewal unless cancelled in writing 60 days before the term ends.",
    disclaimer: "AI-extracted summary. Not legal advice. Verify all terms against the original document.",
    document_type: "Software subscription agreement",
    governing_law: "Sweden",
    payment_terms: { amount: "EUR 2,400 per month", due_date: "30 days from invoice", frequency: "monthly" },
    renewal_terms: "Renews automatically for successive 12-month terms unless either party gives 60 days' written notice.",
    effective_date: "2026-02-01",
    liability_caps: ["Provider's total liability is capped at the fees paid in the 12 months before the claim."],
    confidentiality: "Both parties keep the other's non-public information confidential for 3 years after termination.",
    key_obligations: [
      "Provider keeps the platform available 99.5% of each month.",
      "Client pays undisputed invoices within 30 days.",
    ],
    unusual_clauses: ["Client may not use the platform to benchmark competing products without written consent."],
    termination_date: "2027-01-31",
    termination_clauses: [
      "Either party may terminate for uncured material breach after 30 days' written notice.",
      "Provider may suspend access if an undisputed invoice is more than 45 days overdue.",
    ],
  },
  "agent-trace-analyze": {
    severity: "warning",
    root_cause:
      "The agent called the same search tool five times with near-identical queries and never changed its approach after empty results, so it burned its step budget without progress.",
    step_count: 8,
    failure_type: "loop",
    trace_length: 1840,
    failure_point: "Steps 3 to 7: repeated 'search_documents' calls returning zero results",
    steps_summary: [
      { step: 1, action: "Read the user's question and plan two lookups", status: "success" },
      { step: 2, action: "Call search_documents with the full question", status: "warning" },
      { step: 3, action: "Retry search_documents with a reworded query", status: "warning" },
      { step: 7, action: "Retry search_documents a fifth time", status: "failure" },
      { step: 8, action: "Stop at the step limit without an answer", status: "failure" },
    ],
    suggested_fix:
      "Add a rule that after two empty results the agent must change tools or ask the user a clarifying question, and cap identical tool calls at two per task.",
    patterns_detected: ["loop_detected", "excessive_retries"],
    token_usage_breakdown: { total: 2150, estimated_input_tokens: 1600, estimated_output_tokens: 550 },
  },
  "api-docs-generate": {
    markdown:
      "# Orders API\n\n## Description\n\nCreate and look up customer orders.\n\n## Authentication\n\nSend a bearer token in the `Authorization` header.\n\n## Endpoints\n\n### GET /orders/{id}\n\nReturn one order.\n\n#### Parameters\n\n| Name | In | Type | Required | Description |\n|------|----|------|----------|-------------|\n| id | path | string | yes | Order identifier |\n\n#### Request Example\n\n```\nGET /orders/ord_1042\nAuthorization: Bearer <token>\n```\n\n#### Response Example\n\n```json\n{ \"id\": \"ord_1042\", \"status\": \"shipped\", \"total_cents\": 4900 }\n```\n\n#### Error Codes\n\n| Code | Meaning |\n|------|---------|\n| 401 | Missing or invalid token |\n| 404 | Order not found |\n",
    source_type: "openapi",
    total_endpoints: 1,
    authentication_type: "bearer",
    endpoints_documented: [
      { path: "/orders/{id}", method: "GET", summary: "Return one order", requires_auth: true, parameters_count: 1 },
    ],
  },
  "meeting-notes-extract": {
    summary:
      "Weekly product planning meeting. The team agreed to ship the new onboarding flow on 12 March, moved the reporting redesign to next quarter, and assigned follow-ups on pricing copy and a customer interview round.",
    sentiment: "productive",
    word_count: 412,
    action_items: [
      { owner: "Maria", deadline: "2026-03-05", priority: "high", description: "Finish the pricing page copy" },
      { owner: "Jonas", deadline: null, priority: "medium", description: "Schedule five customer interviews about onboarding" },
    ],
    meeting_type: "planning",
    decisions_made: [
      { context: "Design capacity is limited this quarter", decision: "Move the reporting redesign to Q3" },
      { context: "Beta feedback was positive", decision: "Release the new onboarding flow on 12 March" },
    ],
    follow_up_needed: ["Confirm launch date with support", "Share interview findings at the next meeting"],
    questions_raised: ["Should the free trial be shortened from 14 to 7 days?"],
    transcript_length: 2380,
    attendees_mentioned: ["Maria", "Jonas", "Priya"],
    key_discussion_points: ["Onboarding flow launch", "Reporting redesign timing", "Free trial length"],
  },
  "sql-optimize": {
    dialect: "postgres",
    explanation:
      "The query filtered on a function of the date column, which prevents an index from being used, and selected every column. Filtering on a plain date range and selecting only the needed columns lets Postgres use an index and read far less data.",
    changes_made: [
      "Replaced WHERE DATE(created_at) = '2026-01-15' with a created_at range",
      "Replaced SELECT * with the three columns the caller uses",
    ],
    original_sql: "SELECT * FROM orders WHERE DATE(created_at) = '2026-01-15' AND status = 'paid'",
    optimized_sql:
      "SELECT id, customer_id, total_cents FROM orders WHERE created_at >= '2026-01-15' AND created_at < '2026-01-16' AND status = 'paid'",
    estimated_improvement: "Large on big tables: an index on (status, created_at) turns a full scan into a short range read.",
    index_recommendations: ["CREATE INDEX idx_orders_status_created_at ON orders (status, created_at);"],
  },
  "terms-of-service-extract": {
    source_url: "https://example.com/terms",
    user_rights: [
      "Use the service for personal or internal business purposes",
      "Export your content at any time",
      "Close your account at any time",
    ],
    company_name: "Example Software Inc.",
    key_concerns: [
      "The company may change the terms with 14 days' notice by email",
      "Disputes go to individual arbitration; class actions are waived",
    ],
    last_updated: "2025-09-01",
    governing_law: "State of Delaware, USA",
    age_restriction: "16+",
    readability_score: "moderate",
    arbitration_clause: true,
    class_action_waiver: true,
    liability_limitations: ["Liability is limited to the fees paid in the previous 12 months", "No liability for indirect or consequential loss"],
    termination_conditions: ["Either side may terminate on 30 days' notice", "The company may suspend accounts that breach the acceptable use policy"],
    data_collection_practices: ["Collects account details, usage data and device information", "Shares data with service providers under contract"],
    intellectual_property_notes: ["Users keep ownership of their content and grant the company a licence to host it", "The service and its software remain the company's property"],
  },
  "crontab-generate": {
    next_5_runs: [
      "2026-03-02T09:00:00Z",
      "2026-03-03T09:00:00Z",
      "2026-03-04T09:00:00Z",
      "2026-03-05T09:00:00Z",
      "2026-03-06T09:00:00Z",
    ],
    timezone_note: "Cron runs in the server's timezone, usually UTC. Convert if you mean a local time.",
    human_readable: "At 09:00, Monday to Friday",
    cron_expression: "0 9 * * 1-5",
    input_description: "every weekday at 9am",
  },
  "job-posting-analyze": {
    title: "Senior Backend Engineer",
    company: "Fjordtech AB",
    summary:
      "A senior backend role on a payments team, with a stated salary band and clear requirements. The posting is specific about the stack and team size; the main gap is that the on-call expectations are not described.",
    benefits: ["Private health insurance", "30 days' holiday", "Learning budget of 20,000 SEK per year"],
    location: "Stockholm, Sweden",
    red_flags: ["On-call expectations are not mentioned"],
    source_url: "https://example.com/jobs/senior-backend-engineer",
    salary_range: { max: 85000, min: 70000, period: "monthly", currency: "SEK" },
    remote_policy: "hybrid",
    salary_source: "stated",
    culture_signals: ["Small teams with ownership of their services", "Code review and written design documents are standard"],
    employment_type: "full-time",
    required_skills: ["5+ years backend development", "PostgreSQL", "TypeScript or Go"],
    seniority_level: "senior",
    experience_years: { max: null, min: 5 },
    preferred_skills: ["Payments or fintech experience", "Kubernetes"],
    education_requirement: null,
  },
  "test-case-generate": {
    test_cases: [
      { name: "Adds two positive numbers", input: { a: 2, b: 3 }, category: "happy_path", description: "Returns the sum of two positive integers", expected_output: 5 },
      { name: "Adds a negative number", input: { a: -4, b: 1 }, category: "happy_path", description: "Handles negative operands", expected_output: -3 },
      { name: "Zero is the identity", input: { a: 0, b: 7 }, category: "boundary", description: "Adding zero returns the other operand", expected_output: 7 },
      { name: "Very large integers", input: { a: 9007199254740991, b: 1 }, category: "boundary", description: "Documents the safe-integer limit", expected_output: 9007199254740992 },
      { name: "Missing second argument", input: { a: 1 }, category: "error_case", description: "Rejects a call without both operands", expected_output: null },
      { name: "Non-numeric input", input: { a: "1", b: 2 }, category: "edge_case", description: "Rejects or coerces strings consistently", expected_output: null },
    ],
    total_cases: 6,
    coverage_notes:
      "Covers normal use, zero and sign handling, the integer precision limit and two invalid-input cases. Add cases for floating-point rounding if the function accepts decimals.",
    language_detected: "JavaScript/TypeScript",
  },
};
