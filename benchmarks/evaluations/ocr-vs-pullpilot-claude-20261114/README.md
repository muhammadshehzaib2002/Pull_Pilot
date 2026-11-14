# Pull Pilot vs Alibaba Open Code Review on Claude: partial, 2026-11-14

**Status: incomplete. Do not use for any claim.** The run stopped at 95% of the
Claude 5-hour usage window after one PR that both tools completed. Continue it
with the commands below.

## Setup

| | Pull Pilot | Alibaba Open Code Review (OCR) |
| --- | --- | --- |
| How it reviews | Pull Pilot's review core through the Claude Code adapter ([claude.cjs](../../aacr/claude.cjs)), fixed context, finding verification on | OCR v1.13.3 (checksum-pinned, `375f64c`) in its official Claude Code delegation mode ([ocr-delegate-claude.cjs](../../aacr/ocr-delegate-claude.cjs)): OCR picks files and rules, Claude reviews |
| Model | `claude-sonnet-5-5` | `claude-sonnet-5-5` |
| Claude Code | 2.1.322, subscription sign-in | 2.1.322, subscription sign-in |
| PRs | The 106 AACR-Bench PRs in `prepared-lock.v1.json` | Same 106 |
| Tools allowed | None (code is supplied) | `ocr` and `git` shell commands, Read, Grep, Glob; no edits |

The OCR prompt is OCR's own `delegate-review.md` from the pinned source with two
recorded changes: commit mode (`--commit HEAD`) and report-only instead of
auto-fix, plus a JSON output schema.

## Result so far

| | Pull Pilot | Alibaba OCR |
| --- | --- | --- |
| PRs completed | 6 | 1 |
| PRs both completed | 1 | 1 |
| On that PR: defects located | 1 of 3 | 1 of 3 (the same one) |
| On that PR: findings | 1 | 2 |
| On that PR: input / output tokens | 103,302 / 2,603 | 41,047 / 1,144 |

Pull Pilot alone, on its 6 completed PRs: 4 of 29 defects located, 0 of 2
security references, 7 findings (all on a reference location), 1 silent review.

Scored by location (same file, within 3 lines). Model-free proxy, no AI or human
judging. Full numbers: [score.json](score.json).

## Why so little

- Claude usage was already at 89% of the 5-hour window when the runs started.
- OCR lost 2 PRs to Windows workspace errors, not review failures: `ppy/osu`
  (path over 260 characters; fixed with `core.longpaths`) and
  `ClickHouse/ClickHouse` (`git archive | tar` failed on the very large tree;
  not yet diagnosed). Both are retried on continuation.

## How to continue

Run after the usage window resets, from the repository root. Private run state
lives in the ignored `.benchmark-runs/` folder on the machine that started it.

```sh
CL="C:/Users/TOSHIBA/.vscode/extensions/anthropic.claude-code-2.1.322-win32-x64/resources/native-binary/claude.exe"

# Alibaba OCR: same --out resumes; completed PRs are skipped, failures retried
node benchmarks/aacr/ocr-delegate-claude.cjs --lock benchmarks/aacr/prepared-lock.v1.json --max-cases 106 \
  --model claude-sonnet-5-5 --claude "$CL" --out .benchmark-runs/ocr-claude-full-v1

# Pull Pilot: continuation needs a NEW --out folder each time (v2, v3, ...)
node benchmarks/aacr/claude.cjs --mode live --model claude-sonnet-5-5 --max-cases 106 --max-sessions 1000 \
  --claude "$CL" --verify-findings true \
  --continue-from .benchmark-runs/pp-claude-full-v1/claude-run.json --out .benchmark-runs/pp-claude-full-v2

# Optional: stop both runs at 95% usage
node benchmarks/aacr/claude-usage-watch.cjs "$CL" 0.95 120

# Score on the PRs both completed
node benchmarks/aacr/ocr-claude-score.cjs --pullpilot .benchmark-runs/pp-claude-full-v2/claude-run.json \
  --ocr .benchmark-runs/ocr-claude-full-v1/ocr-claude-run.json --out benchmarks/evaluations/ocr-vs-pullpilot-claude-20261114/score.json
```

Keep Claude Code at 2.1.322: Pull Pilot's continuation refuses a different CLI
version, and the VS Code extension updates itself. If it changes, start a fresh
cohort for both tools and keep this one as historical.

## Limits

- One shared PR: no difference between the tools can be claimed.
- The setups differ by design: OCR's Claude session explores the repository with
  tools; Pull Pilot receives prepared context.
- Not comparable with the `gpt-6.1-sol` AACR results (72 of 441); different model.
- Location matching is a proxy, and no fixed-version false-warning check was run.
