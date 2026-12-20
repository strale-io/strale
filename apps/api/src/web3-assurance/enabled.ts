/**
 * Switched off by default since 2026-12-20. The endpoint ran paid upstream
 * checks on Strale's account without debiting the caller, wrote no audit
 * record, and its audit_url pointed at an id /v1/audit cannot serve (audit
 * finding). It comes back on only when it is billed and audited; until then
 * WEB3_ASSURANCE_ENABLED=true is an operator override for testing.
 */
export function web3AssuranceEnabled(): boolean {
  return process.env.WEB3_ASSURANCE_ENABLED === "true";
}
