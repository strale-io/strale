// Pure logic behind /new-key: a lost API key is replaced with a code sent by email.
// POST /v1/auth/recover sends the code, POST /v1/auth/recover/confirm uses it
// (apps/api/src/routes/auth.ts). Browser script: src/scripts/new-key.ts.

/** The code as the API expects it: a copy from an email can carry spaces or line breaks. */
export function cleanCode(pasted: string): string {
  return pasted.replace(/\s+/g, "");
}

const TOO_MANY = "Too many tries. Please wait five minutes, then try again.";

/** Why no code was sent, by status. The API never says whether the address has an account. */
export function requestErrorMessage(status: number, support: string): string {
  if (status === 400) return "Please enter a valid email address.";
  if (status === 429) return TOO_MANY;
  return `Something went wrong. Please try again, or email ${support}.`;
}

/**
 * Why no new key is shown, by status. Only these refusals are certain to have changed nothing;
 * after any other answer, or none, the key may have been replaced without reaching the page.
 */
export function confirmErrorMessage(status: number | null, ttlMinutes: number): string {
  if (status === 400) return "Please enter your email address and the code.";
  if (status === 401) return `That code did not work. It may be mistyped, already used, older than ${ttlMinutes} minutes, or sent to another address. Check it, or ask for a new code.`;
  if (status === 429) return TOO_MANY;
  return "We could not show you a new key, but your old one may have stopped working. If you still have your old key, try it. If not, or if it no longer works, ask for a new code.";
}
