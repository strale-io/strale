# How we work in Strale (DEC-20270102-L)

Petter asked for these rules on 2 January 2027, as the way we work in Strale. They guide every plan, review and session. Where another text leaves room for judgement, it is read in this light. Where an older plan, program or note says otherwise, these rules win.

## The five rules

1. Keeping a tool costs us almost nothing, so we add as many as we can and keep them.
2. We do not know when or from where demand will come. A large set of tools, shown in more and more channels, is a strategy in itself.
3. We build a robust agent framework, where agents take the initiative to add tools and to find and fix faults.
4. We stay within the law and are not overly conservative. Unless a step clearly crosses a line, we act and then tell.
5. Our growth goals are very ambitious. We focus on reaching them, and on a framework in which Strale runs itself to a high degree.

Petter's own message is kept on the private channel `strale-plans`. The rest of this page is how the session read it.

## What it means in daily work

**1. Add and keep.**
- No tool, page or offer is removed, hidden or held back because it has not sold. There is no date after which it must have sold.
- A weak one gets a better name, a better text or another channel.
- A tool comes off sale only when its answers are wrong or it stops working, until it is fixed; when its source forbids the use; or when a call costs us more than its price and the price cannot be raised.
- "Is there proven demand?" decides what we build first. It is never a reason to say no.

**2. More channels, all the time.**
- There is always a next channel being prepared.
- Listings are made from one set of facts, so that many places stay right without work.
- We count buyers per channel to choose where to put effort, not to take listings down.

**3. Agents take the initiative.**
- Agents look every day for tools to add, channels to join and faults to fix, and start without being asked. The routines are in `config/claude-routines.yaml`: the driver, the scout and the fault finder.
- Finding a fault means fixing its cause and shipping the fix, not writing a report.
- What makes this safe is code: tests, an independent review, a check in production, and a quick way back.

**4. Act, then tell.**
- The law, a source's clear "no" and the "Only Petter decides" list in `AGENTS.md` are the limits. "Unusual" and "nobody has said yes" are not.
- If something is unclear, find out the same day. If the law, a source's terms or whose decision it is stays unclear after that, ask Petter with a recommendation and carry on with the rest.
- If a step is legal, can be undone and is not on that list, do it and say so the same day.
- Do not add a waiting period, a test week, an extra approval or a "later" that no rule asks for. If a rule does ask for one and it holds work back, say so and propose the change.
- Being wrong is fine when it is found quickly and put right. A wrong charge, a leaked secret or an exposed personal detail is not in that group.

**5. Aim high, and build Strale to run itself.**
- Finished work goes on sale the day it is ready. Until the same-day launch (DEC-20270102-B) is live, new tools still need their green week.
- Work runs side by side. One slow item never holds up the others.
- A job that a person, or one long conversation, must remember to do is turned into something that runs by itself.
- Petter's time goes to what only Petter can do, collected and easy to answer.

## What it does not change

The list under "Only Petter decides" in `AGENTS.md`, the named limits in `docs/strategy/2027-01-01-standing-permissions.md`, the data rules in `docs/governance/protocols/SOURCE_RULES.md`, and the review every change gets. Agents do not widen those themselves.

## A test for a plan

Before a plan or a review is finished, ask: does it hold back something that is ready? Does it take away something that costs nothing? Does it wait for an answer nobody needs? If so, change it.
