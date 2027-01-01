"""KYB (know-your-business) verification agent.

LangChain agent that uses Strale tools (via StraleToolkit) to run a company
verification: registry lookup + PEP (politically-exposed-person) screening.
Prints a short summary.

Run: python kyb_agent.py [business_id] [company_name]
Defaults to Nokia Oyj / 0112038-9, a real company that Strale's own test
of finnish-company-data uses.
"""

import os
import sys

from dotenv import load_dotenv
from langchain.agents import create_agent
from langchain_strale import StraleToolkit

load_dotenv()

STRALE_API_KEY = os.environ.get("STRALE_API_KEY")
if not STRALE_API_KEY:
    raise SystemExit(
        "STRALE_API_KEY is not set. Copy .env.example to .env and fill it in.\n"
        "Get a key at https://strale.io/signup (trial eligibility is determined at signup)."
    )
if not os.environ.get("ANTHROPIC_API_KEY"):
    raise SystemExit(
        "ANTHROPIC_API_KEY is not set. Copy .env.example to .env and fill it in."
    )

TOOLS = {"finnish-company-data", "pep-check", "strale_search"}


def main() -> None:
    business_id = sys.argv[1] if len(sys.argv) > 1 else "0112038-9"
    company_name = sys.argv[2] if len(sys.argv) > 2 else "Nokia Oyj"

    # get_tools() turns the whole catalogue into LangChain tools in one call.
    # Keeping only what this check needs keeps the agent's context small.
    # strale_search finds a tool by keyword and is always included.
    toolkit = StraleToolkit(api_key=STRALE_API_KEY)
    tools = [tool for tool in toolkit.get_tools() if tool.name in TOOLS]
    missing = TOOLS - {tool.name for tool in tools}
    if missing:
        raise SystemExit(f"Not available from Strale now: {', '.join(sorted(missing))}")
    print(f"Loaded {len(tools)} Strale tools\n")

    agent = create_agent(
        model="anthropic:claude-sonnet-5",
        tools=tools,
        system_prompt=(
            "You are a KYB (know-your-business) verification assistant. "
            "You have Strale tools for company registry lookups and "
            "compliance screening. Look up Finnish companies by business ID "
            "(format NNNNNNN-N). If given only a name, say you need the "
            "business ID instead of guessing one. "
            "For a full check: call finnish-company-data for registry "
            "status, then pep-check on the company name for "
            "politically-exposed-person screening. Summarize findings "
            "in under 150 words, calling out anything that would block "
            "onboarding."
        ),
    )

    prompt = (
        f"Run a KYB check on {company_name}, Finnish business ID "
        f"{business_id}."
    )
    result = agent.invoke({"messages": [{"role": "user", "content": prompt}]})

    print("=== SUMMARY ===")
    print(result["messages"][-1].content)


if __name__ == "__main__":
    main()
