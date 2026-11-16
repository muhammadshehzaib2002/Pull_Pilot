# Pull Pilot vs Alibaba Open Code Review on Claude

**Status: partial. 58 of 106 PRs completed by both tools; see [REPORT.md](REPORT.md). Location proxy only, and the
two tools did not have the same repository access, so do not use it as a general ranking.**

Both tools review the same 106 AACR-Bench pull requests with the same Claude
model, and are scored on the PRs both complete. Everything needed to continue is
in this repository; progress is saved in [state/](state/), so it can be
continued on any PC (Windows, macOS or Linux).

## Run it on any PC

Needs Node.js 22+, Git (on Windows, Git for Windows), and a Claude subscription
(Pro, Max, Team or Enterprise).

```sh
git clone https://gitlab.com/muhammadshehzaib/pull_pilot.git
cd pull_pilot
git checkout benchmark/ocr-vs-pullpilot-claude

npm run benchmark:ocr-compare -- setup    # one time, no AI calls
npm run benchmark:ocr-compare -- run      # reviews until done, or until Claude usage reaches 95%
```

Then save progress so another PC can continue:

```sh
git add benchmarks/evaluations/ocr-vs-pullpilot-claude-20261114
git commit -m "bench: OCR comparison progress"
git push
```

Or open the project in Claude Code and say: *"Run `npm run benchmark:ocr-compare -- run`,
then commit and push the state folder."*

### What setup does

1. Installs npm dependencies and builds the backend if needed.
2. Downloads Alibaba OCR v1.13.3 for your platform from the official GitHub
   release and checks its published SHA-256. Downloads OCR's own Claude Code
   `delegate-review.md` from the v1.13.3 tag and checks its SHA-256.
3. Finds Claude Code **2.1.322** (the pinned version). If it is missing, installs
   it privately in `.benchmark-runs/claude-cli/`, leaving your normal Claude Code
   untouched. If you are not signed in it prints the `auth login` command.
4. Rebuilds the 106 PR inputs from public GitHub and checks they match
   [prepared-lock.v1.json](../../aacr/prepared-lock.v1.json) exactly. The first
   time this downloads about 2.5 GB and can take hours. It resumes if stopped;
   just run setup again.

### Other commands

| Command | What it does |
| --- | --- |
| `npm run benchmark:ocr-compare -- run --stop-at 0.90` | Stop at 90% usage instead of 95% |
| `npm run benchmark:ocr-compare -- score` | Print the comparison so far and update [score.json](score.json) |
| `npm run benchmark:ocr-compare -- usage` | Show Claude usage (one tiny request) |
| `npm run benchmark:ocr-compare -- retry-failed` | Retry Alibaba PRs that failed for non-usage reasons |
| `--claude <path>` | Use a specific Claude Code 2.1.322 binary |

`run` works in batches of 2 PRs per tool and checks usage between batches, so it
never stops in the middle of a review. If Claude's limit is hit anyway, the
runners stop on their own and the next `run` continues.

## Setup

| | Pull Pilot | Alibaba Open Code Review (OCR) |
| --- | --- | --- |
| How it reviews | Pull Pilot's review core through the Claude Code adapter ([claude.cjs](../../aacr/claude.cjs)), fixed context, finding verification on | OCR v1.13.3 in its official Claude Code delegation mode ([ocr-delegate-claude.cjs](../../aacr/ocr-delegate-claude.cjs)): OCR picks files and rules, Claude reviews |
| Model | `claude-sonnet-5-5` | `claude-sonnet-5-5` |
| Claude Code | 2.1.322, subscription sign-in | 2.1.322, subscription sign-in |
| Tools allowed | None (code is supplied) | `ocr` and `git` shell commands, Read, Grep, Glob; no edits |

The OCR prompt is OCR's own `delegate-review.md` with two recorded changes:
commit mode (`--commit HEAD`) and report-only instead of auto-fix, plus a JSON
output schema.

## State files

- [state/ocr-claude-run.json](state/ocr-claude-run.json): Alibaba OCR progress.
  Completed PRs are skipped; usage-limit stops are retried.
- `state/pullpilot-claude-run.json`: Pull Pilot progress, created by the first
  `run`. Pull Pilot refuses to continue if its code, `package-lock.json`, model
  or Claude Code version changed; then start a new cohort for both tools.
- [state/history/](state/history/): earlier attempts, kept on record:
  - `pullpilot-claude-run-smoke.json` and `pullpilot-claude-run-v1-interrupted.json`:
    the first Pull Pilot runs (6 PRs completed). The v1 run was stopped in the
    middle of a PR, so it cannot be continued. Pull Pilot's fingerprint was also
    changed to ignore line endings, which makes runs portable between Windows and
    macOS. Pull Pilot therefore starts a new chain.
  - `score-20261114-partial.json`: the first score. Only 1 PR was completed by
    both tools, and both located the same 1 of 3 defects (OCR used 41k input
    tokens, Pull Pilot 103k).

## Limits

- The setups differ by design: OCR's Claude session explores the repository with
  tools, while Pull Pilot receives prepared context.
- Not comparable with the `gpt-6.1-sol` AACR results (72 of 441); different model.
- Location matching (same file, within 3 lines) is a proxy, with no AI or human
  judging and no fixed-version false-warning check.
- Setup's full input rebuild has been verified only on the PC that first prepared
  the inputs. A PR that cannot be reproduced is reported by name.
