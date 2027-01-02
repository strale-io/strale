# gold-402

**State on 2027-01-02:** open, but we are already on it, with old text that breaks our
own rules. A second entry would be a duplicate, so this is a correction. Not sent.

**Target:** an issue at https://github.com/Haustorium12/gold-402/issues

**Rules read 2027-01-02:**
[CONTRIBUTING.md](https://github.com/Haustorium12/gold-402/blob/main/CONTRIBUTING.md).

## What it asks for

- A GitHub account. No fee and no terms to accept.
- A stale entry is reported in an issue. A pull request titled "Add …" is for new
  entries only.
- One factual sentence, no marketing language, one entry per service.
- The address must answer a 402. Ours did on 2027-01-02, to GET and POST.

## What it says now

`directory/apis.md`, under Business Intelligence: "Trust layer for AI agents with
250+ independently tested …", "Quality-scored (SQS)" and a fixed price range. The count
is out of date, we no longer publish a quality score, and the prices have changed.

## Exact text

**Issue title:** `Stale entry: Strale (directory/apis.md)`

**Issue body:**

> I maintain Strale. Our entry under Business Intelligence in `directory/apis.md` is
> out of date: the tool count is old, we no longer publish a quality score, and the
> price range has changed. Please replace it with:
>
> ```
> - [Strale](https://api.strale.io/x402/v2/password-strength) — Pay-per-call tools for agents over x402 v2 on Base: company records, EU VAT and IBAN checks, sanctions and PEP screening, and web page reading, with the price in each 402 answer. ([Manifest](https://api.strale.io/.well-known/x402)) ([MCP](https://api.strale.io/mcp)) ([Site](https://strale.io))
> ```
>
> The endpoint is unchanged and answers a 402 without parameters.

## Steps

1. Post the issue from our GitHub account. It is public.
2. When the entry has changed, run `npm run listings -- --only gold-402-listing` and
   update the register row.

It corrects an existing listing, so it needs no 72-hour notice (standing permissions,
number 5).

## DEC-20260422-A pre-flight

1. Imports: none; the three addresses answer. **Pass.**
2. Approved package: none referenced. **Pass.**
3. Description matches: each kind of tool named is in `/x402/catalog`. **Pass.**
4. Neighbours: `JPVerify` and `Sirenic`, one sentence on what it sells plus links. **Pass.**
