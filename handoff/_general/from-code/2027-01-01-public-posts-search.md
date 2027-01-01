Intent: build the first tool under the rule for open networks (DEC-20270101-D): `public-posts-search`, hidden until Petter has answered DQ-61.

# Public posts search, built and not launched

Branch `claude/open-network-posts`, PR #1541.

- A topic becomes one hashtag read on mastodon.social, and only posts written on that server are returned: we have not read the terms of others. Text that reads as a person's name is refused (`apps/api/src/capabilities/lib/person-name.ts`). Its word lists come from `apps/api/scripts/person-name-words.mjs`, which says where to get the downloads.
- Reading an organisation's own Bluesky account was built and taken out: the check that an account is an organisation's refused 11 of 27 famous ones in review, so the listing would have promised more than it gave. The code, tests, terms and texts are in commit `249ba0086bf2237980da526426cc9ac9995acc46` on this branch.
- No post and no author's handle is kept in our records (`apps/api/src/lib/not-kept-outputs.ts`).
- An author who objects is left out through two Railway variables, both empty now. The steps are in `docs/operations/public-posts-objections.md`.
- The package sources name this tool beside `hacker-news-search`, so that their error messages say its posts are not kept. Customers get that with the next release of each package, which is Petter's.
- The balancing note is `docs/dpia/public-posts-search.md`.

Still open:

1. DQ-61: Petter's yes to passing posts on where the network's terms are silent, and to the personal-data label. Until then `npm run new-tools:check` stops the tool on exactly those points, and the manifest says `checks: pending`.
2. The tool has not been run against live answers. The fixtures are invented and follow the published formats. The first live run should count how many Mastodon posts are left after the authors who do not allow indexing are taken out: and after posts from other servers are dropped: if few are, the tool is not worth selling as it is.
