# Pull Pilot vs plain Codex, 20 pull requests - 5 November 2026

**On 20 real public pull requests, Pull Pilot and Codex on its own pointed at almost the same number of known bugs: 14 of 79 for Pull Pilot, 12 of 79 for plain Codex. Pull Pilot caught the one security bug either side found; plain Codex caught none of the 5. With 20 pull requests this is close to a tie, not proof that either one is better.**

This is scored by location (same file, within 3 lines of a known issue), not by AI or human judging.

## What was compared

- **Pull Pilot:** the saved 3 November re-check ([codex-status.v3.json](../../aacr/codex-status.v3.json)), reviewer `c27b9aa`, finding verification on.
- **Plain Codex:** run on 5 November by [plain-codex.cjs](../../aacr/plain-codex.cjs). It used the same model (`gpt-6.1-sol`) and Codex CLI 0.162.0, and got a plain "review the last commit for bugs" prompt with no Pull Pilot code, rules or checks.
- **The 20 pull requests:** the first 20, in [lock](../../aacr/prepared-lock.remaining-20261103.json) order, that the 3 November run completed. They cover 8 languages.

Each plain-Codex workspace held two synthetic commits: the merge-base tree, then the PR head tree. There was no PR title, description, commit messages or later history. Codex ran in its read-only sandbox (no writes, no network) and could run shell commands. Every command is saved in [plain-codex-run.json](plain-codex-run.json). Three were flagged as possibly outside the PR folder: one read the local Maven cache for library sources, and two were false flags on file names containing "benchmark"/"config". None touched benchmark data.

## Results

| On the same 20 PRs | Pull Pilot | Plain Codex |
| --- | ---: | ---: |
| Known real bugs pointed at | **14 of 79** | 12 of 79 |
| Of those, written by people | 5 of 14 | 4 of 14 |
| Security bugs pointed at | **1 of 5** | 0 of 5 |
| All known issues pointed at | 14 of 112 | 14 of 112 |
| Findings | 28 | 35 |
| Findings that point at a known issue | 13 (46%) | 15 (43%) |
| Reviews that reported nothing | 8 | 4 |

Both caught 8 of the same bugs. Pull Pilot alone caught 6, five of them in one ollama PR, plus the waveterm token-logging security bug. Plain Codex alone caught 4, in browser-use, timescaledb, kestra and keycloak.

Plain Codex used 2,310,201 input and 16,063 output tokens in 20 sessions, about 20 minutes in total. Pull Pilot's per-PR usage was not saved. Its 35-PR run used 3,127,887 input tokens in 100 sessions, roughly the same per PR.

## Limits

- 20 PRs is small. One PR (ollama #9746) accounts for most of Pull Pilot's lead.
- Not a same-day pair: Pull Pilot's findings are from 3 November.
- The setups differ on purpose. Plain Codex could explore the whole repo with shell commands. The Pull Pilot side got fixed, prepared context and no shell. This compares "Pull Pilot" with "just ask Codex", not one variable at a time.
- Location matching is a proxy: a finding on the right lines can describe another problem, and a correct finding a few lines away is missed.
- No false-warning check on fixed versions yet, and no human check.

## How to redo it

After `npm run benchmark:aacr:import`:

```sh
node benchmarks/aacr/plain-codex.cjs --lock benchmarks/aacr/prepared-lock.remaining-20261103.json \
  --status benchmarks/aacr/codex-status.v3.json --max-cases 20 --out .benchmark-runs/plain-codex-20261105
node benchmarks/aacr/location-score.cjs --old benchmarks/aacr/codex-status.v3.json \
  --new .benchmark-runs/plain-codex-20261105/plain-codex-run.json \
  --dataset .benchmark-datasets/aacr/dataset.json --out .benchmark-runs/plain-codex-20261105/location-score.json
```

In `location-score.json`, `previous` is Pull Pilot and `current` is plain Codex.
