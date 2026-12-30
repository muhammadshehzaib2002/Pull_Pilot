---
name: pull-pilot-delegate
description: Review a Git diff with the coding agent's own model using Pull Pilot groups, policies and coverage. Use for explicit delegated Pull Pilot reviews without a separate provider key.
---

# Pull Pilot delegated review

Follow the [Pull Pilot workflow](../pull-pilot/SKILL.md), using
`pullpilot delegate review --brief`, then the plan's rules command once, then
its read command for each group ID. Keep the requested commit/branch target throughout.
Group pages carry the diff with new-file line numbers. Finish with the rules'
second pass before reporting. On PowerShell use `pullpilot.cmd`.

You perform the review with your own model. Preparation is not review coverage.
Report findings and uncertain leads separately, retain exclusions and pending
groups, and make edits only when the user requests fixes. For an entire project
including unchanged lines use the [scan workflow](../pull-pilot-scan/SKILL.md).

Older CLI without `--brief`: use `--json` instead and run its `rulesCommand` once, then each `readCommand`.
