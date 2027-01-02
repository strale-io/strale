# DPIA: `public-posts-search`

**Last reviewed:** 2027-01-02 (written by a build session; Petter accepted the two risks in section 5, DEC-20270102-F)
**Owner:** Strale (controller for how the tool selects and leaves out posts; processor for the customer's request)
**Re-review trigger:** a new network or server, a search other than by hashtag, any storage of posts, new terms at mastodon.social, or a complaint from an author

## 1. Description of processing

The customer sends a topic. Strale makes one request to mastodon.social for the
hashtag with that name and returns up to 20 recent public posts that were
written on that server. Posts that come from other Mastodon servers are dropped,
because we have only read the terms of this one. Our own tests of the tool read
the same timeline the same way, and keep no posts either.

**Personal data in the answer**: the text of each post, the author's public
handle, the time, the language and the like, reply and repost counts. The
text can mention other people, who have not chosen to be in it. It can also
reveal opinions, health or faith.

**Label**: name, behaviour (`behavioral`) and special-category
(`sensitive_special`). The third is there because a post can hold such facts
about its author or about someone it mentions, and the tool cannot tell which
posts do. What an author says in public about themselves can fall under
Art. 9(2)(e). What they say about somebody else does not (section 5).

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

**Balance**: authors posted in public on a server whose robots.txt (read on
2027-01-01) leaves the hashtag timeline open to any reader, and whose terms warn
that computers can read their posts. A reader they do not know is to be expected.
A file about them is not. The tool therefore refuses what it recognises as a person, respects the settings
that say "do not index me", leaves out authors who object, leaves out posts marked as sensitive, and keeps
nothing. On those conditions the interest outweighs the intrusion.

## 3. Risks to rights and freedoms

| Risk | Likelihood | Severity | Notes |
|---|---|---|---|
| **Following a private person** through a topic | Medium | High | The check knows about 1,500 common first names, and refuses one that stands beside a word that could be a surname. Section 4 lists what gets through. Reading by hashtag finds few posts about a private person, and never a list of their own posts. |
| **A deleted post lives on** | Low at Strale | Medium | Strale keeps no posts and reads live. The customer's own copy is outside Strale's control; the answer asks them to delete it. |
| **Opinions, health or belief in a post's text** | Medium | Medium | Posts marked as sensitive, or with a content warning, are never returned. Unmarked ones are not recognised. |
| **People mentioned in a post by someone else** | High | Low to medium | They are returned as the author wrote them. They can object to us, but we cannot find posts that mention them. |
| **Reuse against the author's wish**, such as training language models | Medium | Low to medium | The answer says that mastodon.social does not allow it. Strale cannot enforce it. |

## 4. Mitigations

- Topics: handles, email and web addresses, numbers, search operators and text
  that reads as a person's name are refused, uncharged. A topic that holds a
  first name is let through in three cases: it ends as an organisation's name
  does (museum, foundation, Ltd), the first name belongs to a known city or
  company (San Francisco), or only ordinary words stand beside it (Hurricane Ian).
- What the name check misses:
  - first names that are not on the list, which is most of them in some languages,
    such as Vietnamese, Indian and Croatian ones;
  - 176 first names that are also everyday words or places (Grace, Mark, Jordan);
  - a surname alone, or an initial with a surname;
  - a few surnames that are ordinary words;
  - names split up, misspelt, or written with digits or look-alike letters;
  - a short first name, of up to four letters, written as one word with the surname;
  - names in other alphabets than the Latin one.
- The list holds the most common first names in Sweden, Denmark, Norway, Finland,
  Iceland and Turkey (read from Wikidata on 2027-01-01) and common ones from
  other countries.
- How well it does: of 46,000 first names and surnames paired at random from 23
  languages (the lists of @faker-js/faker 10.6.0), it refused 96.7% of those
  whose first name it knows, and 37% of all, because the lists hold many
  first names it does not know. It let 187 of 200 ordinary topics through; Harry Potter and
  Harley Davidson are among those it refuses.
- Authors: only accounts whose setting allows indexing. The answer says how many
  posts were left out.
- An author who objects is left out of every later answer. We keep a keyed hash
  of their address, which nobody can tie to an address without the key. If the list
  cannot be read, the tool refuses to run. Steps:
  `docs/operations/public-posts-objections.md`.
- One request per call, no cache, a slow pace, and a stop when the network
  refuses. When it asks us to slow down (429), we send it nothing until the time
  it names has passed, or five minutes if it names none.
- No post, handle or link is written to our logs, and a test checks that.
- A repeated Idempotency-Key or payment returns the record, not the posts, also
  when the first answer never arrived.

## 5. Residual risk and decision

Two risks are left. The tool's public limitations name both.

1. A person is looked up as a topic under a name the check does not know
   (section 4 lists which). The limitations say that this use is not allowed.
2. A post tells something about somebody else's opinions, health or faith. That
   person has not made it public, the tool cannot recognise such a post, and the
   legal ground for passing it on is not settled.

Petter was told of both, accepted them and approved the sale on 2 January 2027
(DQ-61, DEC-20270102-F).

## 6. What authors are told

We do not write to each author. The ground proposed for that is Art. 14(5)(b), a
disproportionate effort: we keep no address and no posts, and a message to
everyone in every answer would intrude more than the search does. The Privacy page names this tool, its source and the address for
objections (section 2, text approved in DEC-20270102-P).

## 7. Consultation

None yet. An author's objection goes to compliance@strale.io, the address on
the Privacy page, and the author is then left out (section 4). There are no
stored posts to erase. Copies that customers already hold are outside our reach.
