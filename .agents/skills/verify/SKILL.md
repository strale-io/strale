---
name: verify
description: Check the real product the way a customer uses it, by starting it and doing their tasks in a browser or through real API calls, then record what happened. Use when a change touches what a customer sees or does, before its PR is marked ready, after fixing a reported bug, when setting up docs/VERIFY.md, or when asked to verify.
---

# Verify — do what a customer does

SYNCED FROM wow-core — edit there. This file is the method. What is particular to a product (how to
start it, its customer flows) lives in that project's `docs/VERIFY.md`, started from
`.claude/templates/VERIFY.template.md` (wow-core: `templates/VERIFY.template.md`). Not the test
suite: a project's `verify` or `check` command runs tests, this skill uses the product. Tests,
types and reading code never count as a pass here.

## At a commit: decide in seconds

Claude Code may ask for this skill before a commit. Never hold a commit up for it:

- **No `docs/VERIFY.md`, or work still in progress** (a checkpoint, save mode, a review fix with
  more to come): commit. Do not create the file unasked.
- **You are a builder working from a brief:** commit and report. The lane does the run. Exception: a
  brief to set up `docs/VERIFY.md`, where running every flow is the work.
- **This commit finishes the change and the PR is yours:** commit, then do the run below once on
  that commit, before the PR is marked ready.

**Who runs it:** the lane or session that owns the PR. A master hands it to the lane or a check
runner (`PACE_CORE.md` §2a). A reviewer, a check runner or anyone asked only to report makes no
fixes and no file changes.

## The run

1. **Pick the flows** from the brief, the diff against the base branch and `docs/VERIFY.md` (no
   such file: from the first two, and say so in the receipt). `node <this skill>/scripts/flows.mjs
   plan` matches the changed files to the flows and prints the receipt to fill in. It knows paths,
   not meaning: judge the files it says no flow covers.
   - **Do the new thing itself:** have the customer use what this change adds or fixes. An old flow
     passing says nothing about it. Add it to the file only when it is a task customers come for
     or pay for.
   - Then the flows whose "Runs when" matches: that shows nothing old broke.
   - Nothing a customer meets: record "verify: nothing a customer meets" and why, and stop.
2. **Check that it is safe to write.** Before you seed, start or click anything, confirm from the
   configuration (names and hosts, never printed values) that the database, mail, payments and
   other outbound keys are test ones. A preview or a local `.env` can point at production. Cannot tell: `blocked`.
3. **Start your own copy** from a clean tree at the commit you will name, with the old build cache
   deleted, on a free port and in a state folder of its own. Port taken: use another, and never stop
   a process you did not start (GLES-176).
   Make sure it is your process that answers. A stand-in for an outside service is fine when the
   receipt names it. Where the file is out of date, fix it in the same PR.
4. **Quick look first,** where the project has `docs/verify-pages.json`: `node <this
   skill>/scripts/pages.mjs` opens the main pages as each user at three widths and reports broken
   pages, sideways scroll, console errors, failed requests, dead links and what a user must not be
   offered (`--only <paths>` and `--as <user>` narrow it to the pages you changed: seconds, not
   minutes). It reaches no other machine. Fix or report each FOUND line. Then read
   the saved text of every page the change touches: is each sentence true, do the counts agree with
   the lists, can the user do what the page asks? A script cannot see that. A clean quick look is
   never a `pass` for a flow.
5. **Act as the customer.** Enter where they enter, click and type what they would, finish the
   task. Web: Playwright, headless, desktop and phone width (`UX_CORE.md` "Browser checks"). API: a
   real HTTP request with a test key, as the published docs show it. Never set the end state by
   hand (a database write, an internal function, a jumped-to URL). A step the company's own staff
   does in real life (approve an account, release an order): do it as that person, with the tool
   they use, and name it in the receipt. No such tool here: that flow is `blocked`.
6. **Judge the outcome, not the absence of errors.** Compare against "They must end up with":
   work out amounts, dates and counts yourself; reload to see that it was saved; look for error
   text, failed requests and console errors. Read the page text; look at a screenshot where
   layout matters.
7. **Try to break what this change alters:** the "Always try" list, one input nobody planned for,
   awkward data (the longest name and address, an ended or half-finished account; seed data is tidy
   and hides these), and a second route to the same result (another page, a second tab, back and again). Do this at
   phone width too. A guard on one page is often missing on the other. It is broken when the
   customer is told something untrue, is told nothing, or something wrong is saved. Flows that are
   only rerun need no more than the normal path.
8. **Fix, commit, restart, and rerun the flow** from its first step on the new commit. For a
   reported bug, see it fail before the fix when that is possible; otherwise say so. Still failing
   after two rounds: stop and report it.
9. **Stop what you started,** and check that it is gone (stopping `npm` can leave its server
   running). Screenshots stay out of Git.

## The receipt

In the PR body under "Acceptance and evidence" (no PR: in the report). No keys, tokens or cookies.

```
Verify: <commit sha>, <how it was started>. Stand-ins: <none, or which service>
- <flow>: pass | fail | blocked. Did: <steps and input>. Saw: <the value or text on screen>.
- <flow>, tried to break: <input> -> <what happened> (this change | older)
- Pages: <the last line pages.mjs printed>. Screenshots: <where, if the look matters>
- Not verified: <what, and why; or nothing>. Remaining risk: <one line>
```

`node <this skill>/scripts/flows.mjs check --pr <n>` says what the receipt leaves out; run it before
the PR is marked ready. It reads what you wrote, not whether it is true. A change that touches a
flow's files but nothing in the flow (a comment, a rename) may say "Verify: nothing a customer
meets", with the flow's name and the reason.

**Telling whoever asked:** what changed, what you tried and saw, what you could not check, what
could still go wrong. Four short lines and the link, a screenshot where the look matters. Do not say
"done", "fixed" or "works" about anything the receipt does not show as `pass`.

- `pass`: you did it on this commit and saw the outcome. Quote what you saw.
- `fail`: it did not end where it must. The PR is not ready, unless you saw the same fault on the
  base branch. Until you have, it counts as this change's.
- `blocked`: it could not be run here, or its outcome depends on a stand-in. Name what is missing
  and report it to the master as a gap. Reading the code instead is marked `in code` and stays
  `blocked`. For UI, routing, middleware and auth changes a blocked check means not ready
  (`BUILDER_CORE.md` §3), with no exception for a listed flow. Elsewhere, a part that the base
  branch's file already lists under "Cannot be checked here" does not hold the PR: name it, and who
  checks it, under "What the checks would miss". Listing it in the same PR does not count.

Older faults never hold the PR, but each is reported; one that exposes data, money or access goes
to the master at once (`SECURITY_CORE.md`). A later commit makes the lines for the flows it touches
out of date: run those again. One that touches no flow leaves the receipt valid: internal notes, say,
but not a page or API document a customer reads, nor a flow in `docs/VERIFY.md`.

## Setting up a project (once, a master's decision)

Adding `docs/VERIFY.md` is the master's call and its PR says so. The file switches on the run at
commits and lists the flows; the run on a finished change is asked for either way
(`BUILDER_CORE.md` §3).

1. Read `docs/PRODUCT.md`, the flow briefs and the existing browser scripts. Pick the three to
   seven tasks customers come for or pay for, most valuable first. Reuse scripts that already walk
   a flow.
2. Get the app running from a clean checkout and write down exactly what worked. In Claude Code the
   bundled `/run-skill-generator` can record the start-up as `.claude/skills/run-<name>/`; the file
   then points to it. Variable names and fake values only. If the cloud session's own set-up step
   failed, find out why first and write the fix under "Needs". Something the container lacks (a
   database extension, a system package): install it and note the command under "Needs"; if that
   cannot be done, the flows that use it are `blocked`.
3. Run every flow once and put the receipt in the PR. The full test suites are the merge gate's
   job. A flow that will not run here is listed under "Cannot be checked here" with what is
   missing.
4. Give every flow path globs in backticks under "Runs when", so `flows.mjs` can match them.
5. Write `docs/verify-pages.json`: 8 to 12 pages, each with a text that proves it and, per user, the
   buttons they must (`offers`) or must not (`offersNot`) be given. The format is at the top of
   `scripts/pages.mjs`. `expected` is for harmless local noise with a true reason, never for a fault; `errorText` holds
   the product's own error messages.
6. Keep `docs/VERIFY.md` to about a page. A step that surprised you goes under "Good to know".

A PR may change a flow because the product changed, and says so. Making a flow easier so that it
passes is a finding in review.

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "All tests pass, so it works" | Tests check what their author thought of. The customer's task has not been done until someone does it. |
| "The page loads without errors" | Loading is not the task. Finish it and check the result (GLES-013). |
| "The app will not start here, but the code is clearly right" | That is `blocked`. Say what is missing; never write `pass`. |
| "The number looks reasonable" | Work it out from the input and compare. Plausible wrong totals are the ones that ship. |
| "It is a small change" | Then only one flow matches, and the run is short. |
| "It passed on the earlier commit" | Then the receipt is about the earlier commit. Rerun what changed since. |

## Red Flags

- `pass` with no quoted value, text or response.
- Only the happy path was tried, or only tidy seed data.
- A fault moved to `expected` so that the quick look comes out clean.
- Every flow passed and none of them used what the change adds.
- The end state was reached by a script, a seed or a direct URL and not by the customer's steps.
- A flow was edited in the PR it failed on.
- A full run at every checkpoint commit.
- "Port in use", and the run went on against whatever was answering there.
- A real customer, a live key, a real payment or a real inbox anywhere in the run.
