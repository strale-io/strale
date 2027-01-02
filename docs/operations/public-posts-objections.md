# An author asks us to leave their posts out

For `public-posts-search`. Objections arrive at compliance@strale.io, the
address on the Privacy page. The author does not have to give a reason.

Two variables in Railway hold the list (service `strale`, Variables):

- `PUBLIC_POSTS_OBJECTIONS`: one keyed hash for each author, separated by
  commas. Empty until somebody objects.
- `PUBLIC_POSTS_OBJECTION_KEY`: the key for those hashes, used for nothing else.

Nobody can read an address out of the list without the key. Never write an
author's address in the repository, a pull request, an issue or a log.

## Steps

**The same day:** if the list cannot be updated on the day an objection arrives,
a session hides the tool until it is (DEC-20270101-A: a complaint from someone
who owns the data pauses the tool).

Petter does steps 1 to 4, because they need Railway. A session can draft the
reply in step 5.

1. **The first time only:** run `openssl rand -hex 32` and save the result in
   Railway as `PUBLIC_POSTS_OBJECTION_KEY`. Do not change it later.
2. On a computer with the Railway command line linked to the project, run this in
   `apps/api`. It asks for the author's full address (their
   handle and the server it is on) and prints the new list. It changes nothing.

   ```
   railway run --service strale npx tsx scripts/public-posts-objection.ts
   ```

3. Copy the printed line into `PUBLIC_POSTS_OBJECTIONS` in Railway, over the old
   value. Railway restarts the API, and from then on the author is left out.
4. Check that the tool still answers. If the list cannot be read, the tool
   refuses every call, charges nothing and logs
   `public-posts-objections-unreadable` with the number of the faulty entry.
5. Tell the author that it is done and what it covers (below). Keep their email:
   it is the only place the address is written down.

An author who wants out faster can switch off indexing in their own Mastodon
settings. The tool reads that setting on every call.

## What it covers

- Posts written from that address. An author with a new address asks again.
- Not posts by others that mention the author.
- Not copies customers already have. We do not know what they kept.

## If the key is lost or changed

Every entry says which key made it. With another key the tool refuses to run,
so that nobody who objected comes back by accident. Empty the list, save a new
key, and add every author again from the emails.
