/**
 * A 0x-prefixed 20-byte address, or a refusal. Kept apart from
 * alchemy-client.ts so a tool that only checks an address (contract-verify-check,
 * on Sourcify) does not import an Alchemy client it never calls.
 */
export function requireAddress(raw: unknown, field: string): string {
  const address = typeof raw === "string" ? raw.trim() : "";
  if (!address) throw new Error(`'${field}' is required. Provide an Ethereum address (0x...).`);
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) {
    throw new Error(`'${field}' must be an Ethereum address (0x followed by 40 hex characters).`);
  }
  return address;
}
