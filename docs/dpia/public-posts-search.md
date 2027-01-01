# DPIA: `public-posts-search`

**Last reviewed:** 2027-01-01 (written by a build session; Petter has not approved it yet, DQ-61)
**Owner:** Strale (controller for how the tool selects and leaves out posts; processor for the customer's request)
**Re-review trigger:** a new network, a search other than by hashtag or organisation account, any storage of posts, new terms at either network, or a complaint from an author

## 1. Description of processing

The customer sends a topic or an organisation's Bluesky account. Strale makes
one request to mastodon.social or to public.api.bsky.app and returns up to 20
recent public posts.

**Personal data in the answer**: the text of each post, the author's public
handle, the time, the language and the like, reply and repost counts. The
text can name people and can reveal opinions, which may be special-category
data that the author has made public.

**Not returned**: display names, biographies, pictures, follower numbers,
media files, or any list of one person's posts.

**What Strale keeps**: the request, the time, the source, the number of posts,
how many were left out and why, a hash of the answer, and the price. No text
and no handle of an author (`apps/api/src/lib/not-kept-outputs.ts`). An
organisation's own handle is kept when it is the request. The hash cannot be
turned back into the posts; someone who has the whole answer can use it to
show that Strale sent it.

## 2. Necessity and proportionality

**Lawful basis**: Art. 6(1)(f), legitimate interest. The customer needs a basis
of their own for what they do with the posts.

**The interest**: finding out what is said in public about an organisation, a
story or a subject.

**Necessity**: a summary or a count alone would not let the customer check or
cite a post. The handle is returned because the author should be credited and
the original found.

**Balance**: authors posted in public on networks that openly permit automated
reading, so a reader they do not know is to be expected. A file about them is
not. The tool therefore refuses what it recognises as a person, respects the settings
that say "do not index me", leaves sensitive posts out unless asked, and keeps
nothing. On those conditions the interest outweighs the intrusion.

## 3. Risks to rights and freedoms

| Risk | Likelihood | Severity | Notes |
|---|---|---|---|
| **Following a private person** through a topic | Low to medium | High | Names are recognised by common first names only. Rarer names, a surname alone and a name run together in small letters get through. Reading by hashtag finds few posts about a private person, and never a list of their own posts. |
| **Following a person through their Bluesky account** | Low | Medium | Only handles that are a widely known website's whole address are read, and a display name that reads as a person's is refused. A well-known person's own website can still pass. |
| **A deleted post lives on** | Low at Strale | Medium | Strale keeps no posts and reads live. The customer's own copy is outside Strale's control; the answer asks them to delete it. |
| **Opinions, health or belief in a post's text** | Medium | Medium | Posts marked as sensitive are left out by default. Unmarked ones are not recognised. |
| **Reuse against the author's wish**, such as training language models | Medium | Low to medium | The answer says that mastodon.social does not allow it. Strale cannot enforce it. |

## 4. Mitigations

- Topics: handles, email and web addresses, numbers, search operators and text
  that reads as a person's name are refused, uncharged.
- Accounts: see the second risk above. Replies and reposts are left out.
- Authors: on Mastodon only accounts whose setting allows indexing; on Bluesky
  no account or post with the label that hides it from people without an
  account. The answer says how many posts were left out.
- One request per call, no cache, a slow pace for each network, and a stop when
  a network refuses.
- A repeated Idempotency-Key or payment returns the record, not the posts.

## 5. Residual risk and decision

The risk left is a person looked up under a name the check does not know. The
tool's public limitations say so and say that this use is not allowed. Whether
that is acceptable, and the personal-data label itself, is Petter's decision
(DQ-61). The tool stays hidden until then.

## 6. Consultation

None yet. An author's objection goes to compliance@strale.io, the address on
the Privacy page. There are no stored posts to erase. A way to leave out one
author on request does not exist yet.
