/**
 * Input fields that must never be persisted, per capability.
 *
 * A capability's input is normally kept: `transactions.input` stores it (90
 * days before redaction), the audit trail carries `input_hash`, and an
 * Idempotency-Key row carries a fingerprint derived from it. For some inputs
 * that is wrong in kind, not just in duration. `password-strength` tells its
 * callers the password is not stored; before this module that was false, and
 * an unsalted SHA-256 of a weak password is offline-crackable, so a hash of
 * the raw value is no better than the value itself.
 *
 * The rule: the executor receives the REAL input; everything that is written
 * down is derived from a form returned here, where each listed field is
 * replaced by a fixed marker: inputForPersistence for the row and the audit
 * hash, inputForFingerprint for the idempotency fingerprint.
 * A fixed marker hashes to the same value for every password,
 * so neither the row nor any hash derived from it carries information about
 * the secret.
 *
 * Two fields of speech-to-text differ, and say so where they are listed: a
 * sound file is never stored, but its SHA-256 is (MARKED_WITH_HASH), and an
 * address is stored without its query part (STORED_WITHOUT_QUERY).
 *
 * Adding a capability here is a code change on purpose: the list is a privacy
 * promise, and a promise should be reviewed, not configured.
 *
 * Solutions: step inputs are never persisted, only the solution-level
 * `inputs`, keyed by the solution's own field names. The solution rail looks
 * up the SOLUTION slug here, so a solution that feeds a never-persisted field
 * into a step must be listed under its own slug with its own field name. No
 * solution includes `password-strength` today.
 */
import { createHash } from "node:crypto";

import { toStorableJson } from "./storable-json.js";

/** What a never-persisted field holds in every stored or hashed form. */
export const NOT_STORED_MARKER = "[not stored]";

/**
 * slug -> input field names whose value is never persisted. Nor is a hash of
 * it, except for the fields in MARKED_WITH_HASH.
 *
 * A Map, not a plain object: the slug is caller-controlled (it reaches this
 * module before matching, and from a URL path on the solution rail), and a
 * plain-object lookup of "constructor" or "__proto__" returns an
 * Object.prototype member, which would throw and turn a 404 into a 500.
 */
export const NEVER_PERSIST_INPUTS: ReadonlyMap<string, readonly string[]> = new Map([
  ["password-strength", Object.freeze(["password"])],
  ["speech-to-text", Object.freeze(["audio_base64"])],
]);

/**
 * Never-persisted fields whose marker carries the value's SHA-256. Only for
 * values nobody could guess from the hash, such as a sound recording. Who has
 * the same file can tell that it is the same; nobody else learns anything. The
 * fingerprint then tells two files apart, so a reused Idempotency-Key with
 * another recording is a conflict and not the first recording's text.
 */
const MARKED_WITH_HASH: ReadonlySet<string> = new Set(["audio_base64"]);

/**
 * slug -> address fields stored without the query part, which in a signed link
 * is the key to the file. The idempotency fingerprint, of which only a hash is
 * kept, still covers the whole address: another query can be another file.
 */
const STORED_WITHOUT_QUERY: ReadonlyMap<string, readonly string[]> = new Map([
  ["speech-to-text", Object.freeze(["url"])],
]);

function withoutQuery(address: string): string {
  const cut = address.search(/[?#]/);
  const kept = (cut < 0 ? address : address.slice(0, cut)).replace(/^(\s*[a-z][a-z0-9+.-]*:\/\/)[^/]*@/i, "$1");
  return cut < 0 ? kept : `${kept}?[not stored]`;
}

function withoutQueries<T>(slug: string | null | undefined, input: T): T {
  const fields = slug ? STORED_WITHOUT_QUERY.get(slug) : undefined;
  if (!fields || input === null || typeof input !== "object" || Array.isArray(input)) return input;
  const copy = { ...input } as Record<string, unknown>;
  for (const f of fields) if (typeof copy[f] === "string") copy[f] = withoutQuery(copy[f]);
  return copy as T;
}

function markerFor(field: string, value: unknown): string {
  if (!MARKED_WITH_HASH.has(field) || typeof value !== "string") return NOT_STORED_MARKER;
  return `[not stored, sha256 ${createHash("sha256").update(value).digest("hex")}]`;
}

function redactFields(
  input: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> {
  const present = fields.filter((f) => Object.prototype.hasOwnProperty.call(input, f));
  if (present.length === 0) return input;
  const copy: Record<string, unknown> = { ...input };
  for (const f of present) copy[f] = markerFor(f, input[f]);
  return copy;
}

/** `input` with each field listed for `slug` replaced by the marker, or `input` itself. */
function withoutSecrets<T>(slug: string | null | undefined, input: T): T {
  if (!slug || input === null || typeof input !== "object" || Array.isArray(input)) return input;
  const fields = NEVER_PERSIST_INPUTS.get(slug);
  if (!fields) return input;
  return redactFields(input as Record<string, unknown>, fields) as T;
}

/**
 * The form of `input` that is stored for capability `slug`, and that the audit
 * hash is of, so the hash can be checked against the record.
 *
 * - Each field listed for the slug that is present is replaced by
 *   NOT_STORED_MARKER, or by a marker with its SHA-256 (MARKED_WITH_HASH).
 * - An address in STORED_WITHOUT_QUERY loses its query part.
 * - Characters that PostgreSQL refuses (lib/storable-json.ts) are left out.
 *   With one in it the row is not written at all, and over x402 the payment has
 *   settled by then.
 * - When neither applies the SAME object is returned (identity), so the stored
 *   input and the audit hash are byte-for-byte what was sent. The caller's
 *   object is never mutated, so the executor always sees the real value.
 */
export function inputForPersistence<T>(slug: string | null | undefined, input: T): T {
  return withoutSecrets(slug, withoutQueries(slug, toStorableJson(input).value));
}

/**
 * The form of `input` to fingerprint for idempotency.
 *
 * What was sent, unlike inputForPersistence: a character that cannot be stored
 * still counts, because an input without it is another request. Only the hash is
 * kept. The listed fields are replaced when the slug is known. When it is not (a
 * task-routed /v1/do request is fingerprinted before routing resolves the
 * capability), every field listed for ANY capability is replaced, because the
 * request may yet route to one of them and the fingerprint is stored.
 *
 * Consequence, accepted: two requests that differ only in a field with the fixed
 * marker fingerprint identically, so the same Idempotency-Key reused with a
 * different password replays the first result for that customer instead of
 * returning 409. Distinguishing them would require storing something derived
 * from the secret, which is what this module exists to prevent.
 */
export function inputForFingerprint<T>(slug: string | null | undefined, input: T): T {
  if (slug) return withoutSecrets(slug, input);
  if (input === null || typeof input !== "object" || Array.isArray(input)) return input;
  const allFields = [...new Set([...NEVER_PERSIST_INPUTS.values()].flat())];
  return redactFields(input as Record<string, unknown>, allFields) as T;
}
