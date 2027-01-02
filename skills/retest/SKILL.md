---
name: retest
description: Repeat an earlier launch check after fixes and show what was fixed, what still fails and what is new. Use when the user says the problems are fixed or wants a before-and-after report.
argument-hint: "[earlier run folder]"
---

# Retest

Earlier run: $ARGUMENTS (if empty, use the newest folder with a `results.json` under `launchchecks-output/`, and say which one you picked).

The tool is `node "${CLAUDE_PLUGIN_ROOT}/bin/launchchecks.mjs"`, written `lc` below.

1. Run `lc show --run EARLIER` and read its `results.json` for the target and the checks that were done.
2. Run `lc start <same target>` for a fresh copy. If the commit is the same as before, tell the user that no new code was found and ask whether the fixes were pushed.
3. Repeat every check from the earlier run, not only the failures, because a fix can break something else. Follow steps 2 to 6 and the rules of `${CLAUDE_PLUGIN_ROOT}/skills/check/SKILL.md`, and use the same ids for checks you add by hand.
4. If the earlier run has a `review`, do the code review again with `${CLAUDE_PLUGIN_ROOT}/skills/check/references/code-review.md`. A problem that is gone was "no longer seen". Say "fixed" only if a check that failed now passes.
5. Run `lc report --run NEW --baseline EARLIER`.
6. Tell the user what is fixed, still failing, new, and not retested, with the path to `report.html`.
