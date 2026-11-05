# Pull Pilot vs plain Codex, all 106 pull requests - 5 November 2026

**On the 103 pull requests Pull Pilot completed, plain Codex pointed at slightly more known bugs (79 of 441 against Pull Pilot's 72), but Pull Pilot pointed at three times as many security bugs (12 of 34 against 4). On ordinary bugs Pull Pilot adds nothing measurable over asking Codex directly. Its one clear advantage in this test is security.**

This is scored by location (same file, within 3 lines of a known issue), not by AI or human judging.

## What was compared

- **Pull Pilot:** the saved re-check of [2 November](../aacr-recheck-20261102/README.md) plus [3 November](../aacr-recheck-completion-20261103/README.md). Reviewer `c27b9aa`, finding verification on, 103 of 106 completed.
- **Plain Codex:** run on 5 November by [plain-codex.cjs](../../aacr/plain-codex.cjs). It used the same model (`gpt-6.1-sol`) and Codex CLI 0.162.0, and got a plain "review the last commit for bugs" prompt with no Pull Pilot code, rules or checks. All 106 completed.
- **Scoring:** [plain-codex-score.cjs](../../aacr/plain-codex-score.cjs) scores plain Codex on exactly the 103 PRs Pull Pilot completed. The known-issue totals match Pull Pilot's saved totals exactly (742 issues, 441 bugs, 34 security), so both sides are judged on the same answer key.

Each workspace held two synthetic commits: the merge-base tree, then the PR head tree. There was no PR title, description, commit messages or later history. Codex ran in its read-only sandbox (no writes, no network) and could run shell commands. All commands are saved in [plain-codex-run.json](plain-codex-run.json). None touched the benchmark data or the Codex login. The reads outside the PR folder were library sources in the local Maven, Cargo and Go caches and the system Python. Most flagged commands were false flags on repository folders named `benchmarks`.

## Results

| On the same 103 PRs | Pull Pilot | Plain Codex |
| --- | ---: | ---: |
| Known real bugs pointed at | 72 of 441 (16.3%) | **79 of 441 (17.9%)** |
| Of those, written by people | **18 of 81** | 16 of 81 |
| Security bugs pointed at | **12 of 34 (35%)** | 4 of 34 (12%) |
| All known issues pointed at | 85 of 742 | 94 of 742 |
| Findings | 115 | 138 |
| Findings that point at a known issue | **74 (64%)** | 82 (59%) |
| Reviews that reported nothing | 45 | 28 |

- **Reliability:** plain Codex also completed the 3 PRs Pull Pilot fails on every time (Checkmate, laravel, langflow). Four plain runs failed the first time (three code downloads and one 20-minute timeout), and all passed when retried.
- **Same-PR check:** on the 32 PRs where Pull Pilot's per-PR findings survive (the 3 November batch), the result is 23 vs 24 bugs and 1 vs 0 security bugs. That matches the full picture.
- **Usage:** plain Codex used 13.1M input / 101K output tokens in 106 sessions, about 2.6 hours. Pull Pilot used 8.6M input / 121K output tokens in 281 sessions across both days. Plain Codex reads more because it explores the repository.
- 20 of the 106 plain reviews were run earlier the same day ([20-PR comparison](../plain-codex-20261105/README.md)) and reused unchanged.

## Limits

- **The security lead rests on per-PR findings that were lost.** 11 of Pull Pilot's 12 security matches come from the 2 November batch, whose per-PR findings were not saved. They cannot be checked one by one, and a few PRs could account for several matches.
- Not same-day: Pull Pilot's side ran on 2 and 3 November.
- The setups differ on purpose. Plain Codex could explore the repository with shell commands, while the Pull Pilot side had fixed, prepared context. This compares "Pull Pilot" with "just ask Codex", not one variable at a time.
- Location matching is a proxy: a finding on the right lines can describe another problem, and a correct finding a few lines away is missed.
- No false-warning check on fixed versions, and no human check.

## How to redo it

After `npm run benchmark:aacr:import`:

```sh
node benchmarks/aacr/plain-codex.cjs --lock benchmarks/aacr/prepared-lock.v1.json --max-cases 106 \
  --max-used-percent 85 --out .benchmark-runs/plain-codex-full
# re-run the same command to continue after a usage stop; it skips completed PRs and retries failures
node benchmarks/aacr/plain-codex-score.cjs --run .benchmark-runs/plain-codex-full/plain-codex-run.json \
  --out .benchmark-runs/plain-codex-full/score.json
```
