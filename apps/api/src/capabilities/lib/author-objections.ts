import { createHmac } from "node:crypto";

/**
 * Authors who asked Strale to leave their posts out of public-posts-search.
 *
 * Their addresses are in no file and no log. The Railway variable
 * PUBLIC_POSTS_OBJECTIONS holds one entry for each, separated by commas:
 * twelve characters that say which key was used, a dot, and the keyed hash of
 * the address. The key is in PUBLIC_POSTS_OBJECTION_KEY. Without it an entry
 * cannot be traced back to an address, and the address cannot be tested either.
 *
 * A list that cannot be read, or that was made with another key, throws: the
 * tool then reads nothing, rather than return an author who objected.
 *
 * How to add an author: docs/operations/public-posts-objections.md.
 */
const ENTRY = /^([0-9a-f]{12})\.([0-9a-f]{64})$/;
const KEY_CHARS = 32;

const hmac = (key: string, value: string) => createHmac("sha256", key).update(value).digest("hex");
const keyMark = (key: string) => hmac(key, "check").slice(0, 12);

/** "@Writer@Mastodon.Social" and "writer@mastodon.social" are one author. */
const normal = (address: string) => address.trim().replace(/^@/, "").toLowerCase();

/** The entry for one author's full address, such as "@writer@mastodon.social". */
export function objectionEntry(address: string, key: string | undefined): string {
  if (!key || key.length < KEY_CHARS) throw new Error(`PUBLIC_POSTS_OBJECTION_KEY must be set, with at least ${KEY_CHARS} characters.`);
  if (!/^[a-z0-9_]+(?:[.-]+[a-z0-9_]+)*@mastodon\.social$/.test(normal(address))) throw new Error("Give one full address on the server the tool reads, such as @writer@mastodon.social.");
  return `${keyMark(key)}.${hmac(key, normal(address))}`;
}

/** Whether an author's address is on the list. Throws when the list cannot be trusted. No message quotes a value. */
export function readObjections(value: string | undefined, key: string | undefined): (address: string) => boolean {
  if (!value?.trim()) return () => false;
  if (!key || key.length < KEY_CHARS) throw new Error("PUBLIC_POSTS_OBJECTIONS is set and PUBLIC_POSTS_OBJECTION_KEY is not usable.");
  const hashes = new Set(value.split(",").map((part, at) => {
    const entry = ENTRY.exec(part.trim());
    if (!entry) throw new Error(`Entry ${at + 1} of PUBLIC_POSTS_OBJECTIONS cannot be read.`);
    if (entry[1] !== keyMark(key)) throw new Error(`Entry ${at + 1} of PUBLIC_POSTS_OBJECTIONS was made with another key.`);
    return entry[2];
  }));
  return address => hashes.has(hmac(key, normal(address)));
}
