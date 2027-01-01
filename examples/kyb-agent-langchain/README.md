# KYB Agent — LangChain + StraleToolkit

A Python [LangChain](https://python.langchain.com/) agent that runs a KYB
(know-your-business) check — company registry lookup + PEP screening — using
[`langchain-strale`](https://pypi.org/project/langchain-strale/)'s
`StraleToolkit` to expose Strale's capability catalog as LangChain tools.

## What it does

1. Loads Strale's tools as LangChain tools via
   `StraleToolkit(api_key=...).get_tools()` and keeps the three this check needs.
2. Hands them to a `claude-sonnet-5` agent (`langchain.agents.create_agent`).
3. Asks it to verify a company: registry status via `finnish-company-data`,
   then a PEP (politically-exposed-person) screen via `pep-check`.
4. Prints the agent's summary.

## Prerequisites

- Python 3.10+
- A Strale API key — sign up at [strale.io/signup](https://strale.io/signup)
  (trial eligibility is determined at signup)
- An Anthropic API key — [console.anthropic.com](https://console.anthropic.com/settings/keys)

## Install

```bash
cd examples/kyb-agent-langchain
python -m venv venv && source venv/bin/activate  # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
# edit .env with your real STRALE_API_KEY and ANTHROPIC_API_KEY
```

## Run

```bash
python kyb_agent.py
# or with your own target:
python kyb_agent.py 0112038-9 "Nokia Oyj"
```

The default target (`0112038-9` / Nokia Oyj) is a real company that Strale's
own test of `finnish-company-data` uses. Pass any other Finnish business ID as
the first argument. For another country, change the registry tool in
`kyb_agent.py`; `strale_search` finds it.

## What it prints

The number of tools it loaded, then the agent's summary: the company's registry
status and the result of the PEP screening. Exact wording varies from run to run
(it's an LLM). You pay Strale for one `finnish-company-data` and one `pep-check`
call from your wallet, at the prices on [strale.io/tools](https://strale.io/tools),
and Anthropic for the agent loop.

## Use the business ID

`finnish-company-data` also accepts a company name, but names can be close to
each other. Give the agent the business ID so that it checks the right company.

## Verified

The agent ran end-to-end on 2026-08-13 against production `https://api.strale.io`
with the package versions in `requirements.txt`. That run looked up a Swedish
company; the Swedish registry tool is not available now, so the example uses the
Finnish one. The Finnish version has not been run end-to-end yet.

## Other capabilities to try

Add tools to `TOOLS` in `kyb_agent.py`, for example `vat-validate` or
`adverse-media-check`. `strale_search` (built into every toolkit) finds others
by keyword.
