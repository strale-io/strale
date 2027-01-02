import { eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { sourceCopies } from "../db/schema.js";

/**
 * The last good copy of a public source that a tool reads whole and searches in
 * memory. A deploy empties that memory; this does not go with it. One row per
 * source, replaced in place. Public data only: never a customer's content.
 */
export interface SourceCopy {
  /** Goes up when the bytes are written in another way, so an older release's copy is not misread. */
  format: number;
  /** When the source was read, not when the copy was saved. */
  readAt: number;
  records: number;
  data: Buffer;
}
/** The source has sent this many records since then, fewer than the copy holds. */
export interface Fewer { records: number; since: number }

export async function readSourceCopy(source: string): Promise<(SourceCopy & { fewer: Fewer | null }) | null> {
  const [row] = await getDb().select().from(sourceCopies).where(eq(sourceCopies.source, source)).limit(1);
  if (!row) return null;
  const { format, records, data, fewerRecords, fewerSince } = row;
  return { format, readAt: row.readAt.getTime(), records, data: Buffer.from(data), fewer: fewerRecords !== null && fewerSince ? { records: fewerRecords, since: fewerSince.getTime() } : null };
}

/**
 * Keeps the newest reading: of two processes that save at once, the older reading never replaces the newer. Nor does one
 * with over `mostLost` fewer records than the copy has, unless that is null. Says whether this one was kept.
 */
export async function saveSourceCopy(source: string, copy: SourceCopy, mostLost: number | null): Promise<boolean> {
  const row = { format: copy.format, readAt: new Date(copy.readAt), records: copy.records, data: copy.data, fewerRecords: null, fewerSince: null };
  const kept = await getDb().insert(sourceCopies).values({ source, ...row })
    .onConflictDoUpdate({ target: sourceCopies.source, set: row, setWhere: sql`${sourceCopies.readAt} < excluded.read_at${mostLost === null ? sql`` : sql` and ${sourceCopies.records} - ${mostLost}::int <= excluded.records`}` })
    .returning({ source: sourceCopies.source });
  return kept.length > 0;
}

/** Remembers since when the source has been sending fewer records, so that a deploy does not begin that count again. */
export async function noteFewer(source: string, fewer: Fewer): Promise<void> {
  await getDb().update(sourceCopies).set({ fewerRecords: fewer.records, fewerSince: new Date(fewer.since) }).where(eq(sourceCopies.source, source));
}
