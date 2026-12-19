# PR text — Strale third-party integration fixes

Draft text only. Nothing has been opened, pushed or posted.

---

## 1. PipedreamHQ/pipedream

**Title:** `[Components] strale — update descriptions and links, remove unused quality method`

**Body** (follows `.github/pull_request_template.md`):

```markdown
## Summary

I maintain Strale. This updates the Strale component to match the live API.

- The app and action descriptions mentioned quality scores and a "290+" count. The API no longer returns quality scores, and the count changes often, so both are removed.
- Documentation links moved from strale.dev to strale.io (`/docs`; the catalog link now points to `/tools`).
- Removed `getQuality()` from `strale.app.mjs`. Its endpoint, `/v1/quality/{slug}`, has been deleted and now returns 404. No action called it.
- Bumped all three actions and `package.json` (0.1.1 → 0.1.2). No props, keys or request logic changed.

## Checklist
Please check the following items before your PR can be reviewed:

### Versioning
- [x] All components updated in this PR had their version updated (`0.0.1` for new ones)
- [x] The app updated in this PR had its `package.json`'s version updated

### New app
If this is a new app, please submit [an app integration request](https://github.com/PipedreamHQ/pipedream/issues/new?template=app---service-integration.md) - the PR will only be reviewed after the app is integrated.
- [x] The app updated in this PR is already integrated

### CodeRabbit review
After the PR is opened, and if new changes are pushed, CodeRabbit will automatically review it. Do not 'mark as resolved' CodeRabbit's comments, but reply to them instead, whether you agree (and update the PR accordingly) or disagree.
- [ ] I have addressed or acknowledged all of CodeRabbit's review comments
```

---

## 2. activepieces/activepieces

**Title:** `fix(strale): replace broken Trust Profile endpoint, update descriptions`

**Body** (follows `.github/pull_request_template.md`; the Linear ticket and "If this goes wrong" headings are left out because they apply to internal, tier-high PRs):

```markdown
## Description

I maintain Strale. This fixes one broken action in the Strale piece and updates outdated text.

- The **Trust Profile** action called `/v1/internal/trust/...`. That endpoint returns 401 for every caller, so the action always failed. It now calls the public `GET /v1/public/ops/tests/{capabilities|solutions}/{slug}` endpoint, which needs no key, and is renamed **Test Results**. The action key `trust_profile` and its props stay the same, so existing flows keep their step.
- The piece, Search and Execute descriptions mentioned quality scores, fixed counts ("271", "27 countries", "Five free") and trial credits, none of which match the API now. Those descriptions are rewritten.
- Signup and documentation links moved from strale.dev to strale.io. The README is updated to match.
- The changed English strings are re-keyed in every `src/i18n/*.json` file, with translations added. `zh-TW.json` keeps English values, like the rest of that file.
- Version bumped from 0.2.5 to 0.2.6.

## How was this tested?

Checked the endpoints with curl: the old `/v1/internal/trust/capabilities/iban-validate` returns 401; the new `/v1/public/ops/tests/capabilities/iban-validate` and `/v1/public/ops/tests/solutions/kyb-essentials-se` return 200 with test results, also when a Bearer header is sent. The only code change is the URL in `trust-profile.ts`; everything else is strings and the version.

### Breaking change?  (required — CI fails if this is left unedited)

- [x] no — reviewed, not breaking
- [ ] yes — technical (removed/renamed API field or endpoint, dropped column, new required field, removed/required env var)
- [ ] yes — functional (default/limit/behaviour change, new self-hosted setup step)

The action key and props are unchanged. The action's output shape changes, but the old endpoint never returned a successful response, so no working flow relied on it.

### Security impact?  (required — CI fails if this is left unedited)

- [x] no — reviewed, no security impact
- [ ] yes — security-sensitive (call out the risk and mitigation in the description above)
```
