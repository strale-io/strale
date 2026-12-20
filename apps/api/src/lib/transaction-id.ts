/**
 * Transaction ids are UUIDs. A public route that passed any other string
 * to Postgres got a cast error and answered 500 (audit finding,
 * 2026-12-20); checking the shape first turns that into a 400.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isTransactionId(value: string): boolean {
  return UUID_RE.test(value);
}
