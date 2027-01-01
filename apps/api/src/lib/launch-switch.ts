/**
 * The three-way launch switch shared by features that ship switched off
 * (recurring monitors, monthly plans):
 *
 *  - "true" → "on": launched, for every account;
 *  - "internal:<account id>[,<account id>…]" → "internal": only the listed
 *    accounts. Everyone else gets the same 404 as when it is off, and nothing
 *    is published;
 *  - unset or anything else → "off". That includes "internal" without a list,
 *    and a list with one entry that is not an account id.
 *
 * The accounts are listed by id, not recognised by their email address as in
 * lib/internal-accounts.ts: signup does not verify that the caller owns the
 * address, so anyone could register one that rule matches.
 */

export type LaunchMode = "off" | "internal" | "on";

const INTERNAL_PREFIX = "internal:";
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The accounts internal mode is open to; empty in every other mode. */
export function launchAccountIds(value: string | undefined): string[] {
  if (!value?.startsWith(INTERNAL_PREFIX)) return [];
  const ids = value.slice(INTERNAL_PREFIX.length).split(",").map((id) => id.trim().toLowerCase());
  return ids.every((id) => ACCOUNT_ID.test(id)) ? ids : [];
}

export function launchMode(value: string | undefined): LaunchMode {
  if (value === "true") return "on";
  return launchAccountIds(value).length ? "internal" : "off";
}
