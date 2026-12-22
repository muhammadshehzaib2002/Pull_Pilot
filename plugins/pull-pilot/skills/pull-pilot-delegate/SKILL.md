---
name: pull-pilot-delegate
description: Review a Git diff with the coding agent's own model using Pull Pilot groups, policies and coverage. Use for explicit delegated Pull Pilot reviews without a separate provider key.
---

# Pull Pilot delegated review

Follow the [Pull Pilot workflow](../pull-pilot/SKILL.md), using
`pullpilot delegate review --json` and each returned group's `readCommand`.
Keep the requested commit/branch target throughout. Group responses provide
both the full assigned diff and resolved rules, replacing the separate
preview/rules/diff sequence. On PowerShell use `pullpilot.cmd`.

Finish protocol (the CLI enforces it): review each group, `pullpilot ledger mark <group> --reviewed`
(or `--skipped`/`--failed` with a reason), `pullpilot delegate submit --file <findings.json>` with a
skeptic verdict on every finding, then `pullpilot delegate finish`. Exit `4` means it is not complete;
fix what it lists. Report the final summary it prints.

You perform the review with your own model. Preparation is not review coverage.
Report findings and uncertain leads separately, retain exclusions and pending
groups, and make edits only when the user requests fixes. For an entire project
including unchanged lines use the [scan workflow](../pull-pilot-scan/SKILL.md).
