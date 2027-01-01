/**
 * Prints the new value of PUBLIC_POSTS_OBJECTIONS with one more author on it.
 * It changes nothing itself. The steps are in docs/operations/public-posts-objections.md.
 *
 *   cd apps/api && npx tsx scripts/public-posts-objection.ts
 *
 * The address is read from the keyboard, so that it ends up in no shell history.
 */
import { createInterface } from "node:readline/promises";
import { objectionEntry, readObjections } from "../src/capabilities/lib/author-objections.js";

const key = process.env.PUBLIC_POSTS_OBJECTION_KEY;
const list = process.env.PUBLIC_POSTS_OBJECTIONS?.trim() ?? "";

const lines = createInterface({ input: process.stdin, output: process.stderr });
try {
  const address = await lines.question("The author's full address, such as @writer@mastodon.social: ");
  const entry = objectionEntry(address, key);
  if (readObjections(list, key)(address)) {
    console.error("This author is already on the list. Nothing to change.");
  } else {
    console.error("Set PUBLIC_POSTS_OBJECTIONS to this, in one line:");
    console.log(list ? `${list},${entry}` : entry);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  lines.close();
}
