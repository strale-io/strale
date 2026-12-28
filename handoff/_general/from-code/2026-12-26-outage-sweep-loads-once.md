# The outage sweep loads each tool once

`upstream-failure-replay-unrecorded.test.ts` reloaded a tool's whole module
graph for each of its six failure modes, and was the slowest test file by far
(291 s of the apps/api suite in a cloud container, now 84 s). It now loads each
tool once and moves the clock 25 hours between modes, so robots.txt answers,
source cool-downs and breakers remembered from one mode have expired in the
next. Without the clock change 33 tools answered from memory instead of meeting
the failure. All 1,218 compared cases gave the same result and made the same
number of network attempts before and after.
