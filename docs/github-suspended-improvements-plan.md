# Improvements While GitHub Is Suspended

Work that does not need GitHub: the local/CLI path, review quality, docs and reliability.
Tick items off as they land.

## Priority order

1. Simplify and polish the local delegated review flow (skills/plugins + shorter commands).
2. Improve review quality signals (verification visibility + cleaner benchmarks).
3. Tighten documentation around the local path.
4. Harden reliability on large changes and edge cases.
5. One-command self-hosting.

## 1. Local / CLI experience (highest impact)

Main friction: delegated review needs a long prompt pasted into Claude Code or Codex.

- [x] Make the agent skills/plugins (`.claude-plugin`, `.agents/plugins`) installable, so the agent knows the `pullpilot delegate` commands without a long prompt.
  `pullpilot agents install` shipped in 6e4eb03; docs and the website's local-review page now lead with it (old prompt kept as a fallback for CLIs before 1.2.0), and source links point at GitLab. CLI 1.2.0 was published to npm on 2026-10-30; the public `latest` tag, archive integrity and a fresh registry installation were verified.
- [x] One command that does the heavy lifting (`pullpilot review` or `pullpilot delegate review`) — prints a short ready-to-paste instruction, or works directly with the installed skill.
  `pullpilot delegate review` shipped in 6e4eb03 and ends with the one-line request for the installed skill.
- [x] More readable preview output: clear file groups, estimated tokens, why files were skipped.
  `delegate review` text now numbers groups, lists one file per line, gives each group its own reason and plain skip reasons; JSON keeps full IDs and codes.
- [x] Smoother `pullpilot scan .` and full-project audit: progress indicators, clearer grouping explanations.
  Progress already existed. Scan now groups files with what they import and code with its test (this repo: 293 → 164 groups), and uses the same readable layout.
- [x] `--json` and `--markdown` report modes the agent can consume and present.
  Shipped in 6e4eb03; scan's Markdown is now titled "audit plan", and `rules`/`context` accept `--json` too.
- [x] Clean support for more coding agents (Cursor rules, Cline, etc.).
  `agents install` now names GitHub Copilot CLI, Gemini CLI and Windsurf (all read `.agents/skills`), and the website lists all seven. Still to do: try each in the real app using [the checklist](agent-integration-checklist.md).

## 2. Review quality & trust signals

- [x] Make finding verification more visible and robust (local and hosted): show verified vs. unverifiable per finding.
  The check, worth-a-look list, hosted summary line and dashboard card already existed. The CLI now labels each finding double-checked, not double-checked, or found by a scanner, and sums the check in one sentence.
- [x] Publish cleaner benchmark results (site/GitLab): precision, false-positive rate, comparison with a baseline (Claude Code alone, Alibaba ocr), clear methodology.
  [docs/benchmark-results.md](benchmark-results.md) collects every recorded run. Still missing: a same-model "Claude Code alone" baseline and a real-PR false-warning rate; not on the website yet.
- [x] Better rule discovery from CLAUDE.md, AGENTS.md, existing code style and past fix commits.
  All of these were already read. Added `.windsurf/rules/`, `.devin/rules/`, `.clinerules/` and `.cline/rules/`, and assistant `skills/` folders are now never mistaken for rules.
- [ ] Better severity calibration; fewer noisy low-value findings.
  Measured, and noise is not the problem: 56 of 59 judged findings valid on AACR, 0 incorrect comments on 8 real PRs. The gap is recall (41 of 86 reviews silent). Change prompts only with a paid before/after benchmark run.
- [x] Clearer local coverage report, e.g. "Reviewed 14/18 changed files. Skipped 4 because of size / language / ignore rules".
  `pullpilot review` now prints "Reviewed X of Y changed files. Not reviewed: …" with plain reasons.

## 3. Documentation & onboarding

- [ ] One-page "Quick Start – Local Review in 60 seconds" as the primary path while GitHub is down.
- [ ] Shorter, more reliable example prompts.
- [ ] Troubleshooting section: PowerShell, Node version, agent not finding the CLI, large repos.
- [ ] One place explaining the three modes:
  - Delegated (Claude Code / Codex model)
  - Direct local (`pullpilot review` with your own key)
  - Hosted GitHub App
- [ ] More real (anonymized) example outputs: good findings vs. weak findings.

## 4. Reliability & edge cases

- [ ] Very large diffs / monorepos: smarter grouping, clearer limits, progressive review.
- [ ] More robust file selection: binary detection, generated files, lockfiles, large files.
- [ ] Keep hardening comment delivery reliability and recovery.
- [ ] More accurate context engine (import graph); disclose clearly when coverage is partial.
- [ ] Better timeout / cancellation / retry behaviour for long reviews.

## 5. Self-hosting & operator experience

- [ ] One `docker compose up` that just works.
- [ ] Clear docs for running with only Ollama (no cloud keys).
- [ ] Operator controls for model selection, rate limits and cost visibility.

## 6. Smaller polish

- [ ] Better Windows PowerShell experience.
- [ ] Consistent naming and help text across all CLI commands.
- [ ] Proper CLI versioning with changelog / upgrade notes.
- [ ] `pullpilot doctor`: checks Node, Git, agent presence and configuration.
