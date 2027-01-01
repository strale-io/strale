/** In the API a caller key shares scarce resources fairly. A run has one caller, so there is nothing to share out. */
export function currentCallerKey(): string | null {
  return null;
}
