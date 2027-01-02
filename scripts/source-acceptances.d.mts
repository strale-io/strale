/** Types of source-acceptances.mjs for vendor-terms.test.ts. */
export declare const DECISIONS: string;
export declare const ACCEPTED_HOSTS: string;
export declare const DECISION_ID: RegExp;
export declare function acceptanceProblems(
  record: { resale: string; capabilities: readonly string[]; hosts: readonly string[]; decision_ref: string; accepted_in?: string },
  from: { read: (path: string) => string },
): string[];
