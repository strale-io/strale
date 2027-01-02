/** Whether the runtime knows an IANA time zone name. */
export function isTimeZone(name: unknown): name is string {
  if (typeof name !== "string" || name === "") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    // degraded-ok: a classifier, not a fetch: Intl throws for a name it does not know, and the caller then takes the zone from the boundary data.
    return false;
  }
}
