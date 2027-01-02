# Gemini CLI extensions gallery

**State on 2027-01-02:** open. Not submitted. Needs one act from Petter: a small
new public repository.

**Target:** https://geminicli.com/extensions/

**Rules read 2027-01-02:**
[releasing.md](https://github.com/google-gemini/gemini-cli/blob/main/docs/extensions/releasing.md)
and [reference.md](https://github.com/google-gemini/gemini-cli/blob/main/docs/extensions/reference.md)
in `google-gemini/gemini-cli`.

## What it asks for

- No form, no fee, no terms to accept. A crawler looks once a day for public
  GitHub repositories that have the topic `gemini-cli-extension` and a valid
  `gemini-extension.json` at the root of the repository or of its release archive.
- The name is lowercase with dashes.
- An account only on GitHub, which we have.

## Why a repository of its own

The manifest must be at the root, and the CLI installs from the repository's
latest GitHub release when there is one. Our main repository's releases are npm
package releases without this file, and a full clone is large. So the extension
should live in `strale-io/strale-gemini-extension`. Creating a repository is
Petter's decision (standing permissions, number 8).

## Exact files

- [`gemini-cli-extension/gemini-extension.json`](gemini-cli-extension/gemini-extension.json)
- [`gemini-cli-extension/README.md`](gemini-cli-extension/README.md)
- `LICENSE`: copy `packages/cursor-plugin/LICENSE` (MIT, Moonlighter AB).

**Repository description:** Strale for Gemini CLI: pay-per-call tools for agents,
through one hosted MCP server.

**Topics:** `gemini-cli-extension`, `gemini-cli`, `mcp`, `x402`

## Steps

1. Put the 72-hour notice: the message to Petter in chat and its line in
   `docs/company/DECISION-QUEUE.md` on `main`, with the exact text above (standing
   permissions, "A notice"). Go on only when 72 hours have passed without an objection.
2. Petter creates the public repository `strale-io/strale-gemini-extension`, empty.
3. A session adds the three files at its root and makes no GitHub release.
4. Petter or a session with admin rights sets the description and topics.
5. Run `gemini extensions install https://github.com/strale-io/strale-gemini-extension`.
6. After two days, look for it in the gallery and update the register row.

## Checked here

With Gemini CLI 0.74.1 on 2027-01-02, in an empty home folder:
`gemini extensions validate` passed without warnings, a local install without a
key succeeded, and `gemini mcp list` showed the server as Connected. Not tried: a
real conversation (needs a Google account) and an install from GitHub (the
repository does not exist).

## Worth knowing

The gallery says that Gemini CLI was replaced by Antigravity CLI on 18 June 2026
for people on the free tier and Google One. It reaches fewer people than its size
suggests, so do the Vercel registry first.

## DEC-20260422-A pre-flight

1. Imports: none; the server answers. **Pass.**
2. Approved package: none referenced, hosted server only. **Pass.**
3. Description matches what it does: one MCP server, tools named as they are. **Pass.**
4. Neighbours: gallery cards show name and one description line; ours has the same. **Pass.**
