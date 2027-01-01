Intent: build the first tool under the rule for open networks (DEC-20270101-D): `public-posts-search`, hidden until Petter has answered DQ-61.

# Public posts search, built and not launched

Branch `claude/open-network-posts`, on top of `claude/posts-not-kept`, which is on top of `claude/open-networks-rule`.

- A topic becomes one hashtag read on mastodon.social. An account is an organisation's own Bluesky feed, and is refused unless its handle, its website (top 10,000 in Chrome, or a public body's) and its name all show that.
- No post and no author's handle is kept in our records (`apps/api/src/lib/not-kept-outputs.ts`).
- The balancing note is `docs/dpia/public-posts-search.md`.

Still open:

1. DQ-61: Petter's yes to passing posts on where the networks' terms are silent, and to the personal-data label. Until then `npm run new-tools:check` stops the tool on exactly those points, and the manifest says `checks: pending`.
2. The tool has not been run against live answers. The fixtures are invented and follow the published formats. The first live run should count how many Mastodon posts are left after the authors who do not allow indexing are taken out: if few are, the tool is not worth selling as it is.
3. Bluesky's Terms of Service were searched, not read word for word.
4. Whether nytimes.com, the example account, passes the account check has not been tried live. The first live run should try it and about ten other organisations. bsky.app is refused: its account is called Bluesky.
5. There is no way yet to leave out one author who asks us to.
