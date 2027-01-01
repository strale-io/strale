# DPIA: `public-posts-search`

**Last reviewed:** 2027-01-01 (written by a build session; Petter has not approved it yet, DQ-61)
**Owner:** Strale (controller for how the tool selects and leaves out posts; processor for the customer's request)
**Re-review trigger:** a new network, a search other than by hashtag, any storage of posts, new terms at mastodon.social, or a complaint from an author

## 1. Description of processing

The customer sends a topic. Strale makes one request to mastodon.social for the
hashtag with that name and returns up to 20 recent public posts.

**Personal data in the answer**: the text of each post, the author's public
handle, the time, the language and the like, reply and repost counts. The
text can name people and can reveal opinions, which may be special-category
data that the author has made public.

**Not returned**: display names, biographies, pictures, follower numbers,
media files, or any list of one person's posts.

**What Strale keeps**: the request, the time, the source, the number of posts,
how many were left out and why, a hash of the answer, and the price. No text
and no handle of an author (`apps/api/src/lib/not-kept-outputs.ts`). The hash
cannot be turned back into the posts; someone who has the whole answer can use
it to show that Strale sent it.

## 2. Necessity and proportionality

**Lawful basis**: Art. 6(1)(f), legitimate interest. The customer needs a basis
of their own for what they do with the posts.

**The interest**: finding out what is said in public about an organisation, a
story or a subject.

**Necessity**: a summary or a count alone would not let the customer check or
cite a post. The handle is returned because the author should be credited and
the original found.

**Balance**: authors posted in public on a network that openly permits automated
reading, so a reader they do not know is to be expected. A file about them is
not. The tool therefore refuses what it recognises as a person, respects the settings
that say "do not index me", leaves sensitive posts out unless asked, and keeps
nothing. On those conditions the interest outweighs the intrusion.

## 3. Risks to rights and freedoms

| Risk | Likelihood | Severity | Notes |
|---|---|---|---|
| **Following a private person** through a topic | Medium | High | The check knows about 750 common first names, and refuses one that stands beside a word that could be a surname. Section 4 lists what gets through. Reading by hashtag finds few posts about a private person, and never a list of their own posts. |
| **A deleted post lives on** | Low at Strale | Medium | Strale keeps no posts and reads live. The customer's own copy is outside Strale's control; the answer asks them to delete it. |
| **Opinions, health or belief in a post's text** | Medium | Medium | Posts marked as sensitive are left out by default. Unmarked ones are not recognised. |
| **Reuse against the author's wish**, such as training language models | Medium | Low to medium | The answer says that mastodon.social does not allow it. Strale cannot enforce it. |

## 4. Mitigations

- Topics: handles, email and web addresses, numbers, search operators and text
  that reads as a person's name are refused, uncharged. A topic that holds a
  first name is let through in three cases: it ends as an organisation's name
  does (museum, foundation, Ltd), the first name belongs to a known city or
  company (San Francisco), or only ordinary words stand beside it (Hurricane Ian).
- What the name check misses:
  - rarer first names;
  - 113 first names that are also everyday words or places (Grace, Mark, Jordan);
  - a surname alone, or an initial with a surname;
  - a few surnames that are ordinary words;
  - names split up, misspelt, or written with digits or look-alike letters;
  - a first name of two or three letters written as one word with the surname;
  - names in other alphabets than the Latin one.
- How well it does: of 46,000 first names and surnames paired at random from 23
  languages (the lists of @faker-js/faker 10.6.0), it refused 98.5% of those
  whose first name it knows, and 31% of all, because the lists hold many rare
  first names. It let 187 of 200 ordinary topics through; Harry Potter and
  Harley Davidson are among those it refuses.
- Authors: only accounts whose setting allows indexing. The answer says how many
  posts were left out.
- One request per call, no cache, a slow pace, and a stop when the network
  refuses.
- A repeated Idempotency-Key or payment returns the record, not the posts, also
  when the first answer never arrived.

## 5. Residual risk and decision

The risk left is a person looked up as a topic under a name the check does not
know (section 4 lists which). The tool's public limitations say so and say that this use is not allowed. Whether
that is acceptable, and the personal-data label itself, is Petter's decision
(DQ-61). The tool stays hidden until then.

## 6. Consultation

None yet. An author's objection goes to compliance@strale.io, the address on
the Privacy page. There are no stored posts to erase. A way to leave out one
author on request does not exist yet.
