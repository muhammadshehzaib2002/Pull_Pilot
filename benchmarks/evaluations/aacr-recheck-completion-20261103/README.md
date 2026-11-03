# Alibaba benchmark re-check, finished - 3 November 2026

**The 2 November re-check now covers the whole cohort: 103 of the 106 pull requests completed. Across all of them, Pull Pilot pointed at 72 of 441 known real bugs (16.3%) and 12 of 34 security bugs. On the 84 pull requests that both the 28 October run and this re-check completed, it pointed at 53 of 338 known bugs, up from 36 (15.7% vs 10.7%), and 7 of 26 security bugs, up from 2.**

This is scored by location, not by AI or human judging.

## What was run

The [2 November re-check](../aacr-recheck-20261102/README.md) stopped at the usage limit after 75 of the 106 pull requests, and 4 of those 75 failed. This run reviewed the other 35: the 31 that were never attempted (positions 76-106 in `prepared-lock.v1.json`) plus the 4 that failed (positions 26, 58, 73 and 75).

The settings were the same as on 2 November. The reviewer was `c27b9aa`, the runner `05abc47`, and the model `gpt-6.1-sol` with finding verification on. Neither the reviewer nor the runner changed between the two days. Usage stop was 85%.

The 2 November saved run had been deleted, so this is a **separate run, joined by adding totals**, not a `--continue-from` continuation. The two sets of pull requests do not overlap, so nothing is counted twice.

## Results

| | 2 Nov (71 PRs) | 3 Nov (32 PRs) | **Together (103 PRs)** |
| --- | ---: | ---: | ---: |
| Known real bugs pointed at | 49 of 296 | 23 of 145 | **72 of 441 (16.3%)** |
| Of those, written by people rather than AI tools | 12 of 60 | 6 of 21 | 18 of 81 |
| Security bugs pointed at | 11 of 29 | 1 of 5 | **12 of 34** |
| Reviews that reported nothing | 31 | 14 | 45 |
| Findings | 77 | 38 | 115 |

Compared with the 28 October run on the pull requests both completed:

| On the same PRs | 28 Oct | Re-check |
| --- | ---: | ---: |
| 2 Nov batch (52 PRs): known real bugs | 17 of 193 | 30 of 193 |
| 3 Nov batch (32 PRs): known real bugs | 19 of 145 | 23 of 145 |
| **Both (84 PRs): known real bugs** | **36 of 338 (10.7%)** | **53 of 338 (15.7%)** |
| Both: security bugs | 2 of 26 | 7 of 26 |
| Both: reviews that reported nothing | 40 | 38 |

The gain is smaller on this batch than on the first one: 19 to 23 bugs, against 17 to 30. Counting confirmed findings only, without the **worth a look** ones, the combined 84 pull requests come to 42 of 338 bugs and 5 of 26 security bugs. That is still above 28 October.

## The 4 that failed on 2 November

- **vllm** failed on 2 November only because of the usage limit. It completed this time.
- **Checkmate, laravel and langflow failed again, the same way.** So these look like real problems in how Pull Pilot handles these PRs, not bad luck:
  - laravel fails before any model call is made (0 sessions, 0 review groups).
  - Checkmate completes all 3 review groups and is then rejected by Pull Pilot's own answer check.
  - langflow completes 5 groups but leaves some files unreviewed (`PARTIAL`).

## Run details

| Measurement | Result |
| --- | ---: |
| Pull requests planned / completed / failed | 35 / 32 / 3 |
| Model sessions | 100 |
| Input / output tokens | 3,127,887 / 43,798 |
| Findings (confirmed + worth a look) | 48 (41 + 7) |
| Double-check: confirmed / worth a look / rejected | 41 / 7 / 0 |
| 5-hour usage at the end | 83% |

Inputs were prepared on 3 November from the pinned public sources, and all 35 were available. One is byte-identical to 28 October. The other 34 differ, as the 35 re-prepared on 2 November did, because preparation code changed on 27 October. The preparation code is the same as on 2 November, but no diff fingerprints from that run survive, so a byte match with it cannot be shown. The lock for this run is [prepared-lock.remaining-20261103.json](../../aacr/prepared-lock.remaining-20261103.json). Full numbers are in [results.json](results.json).

## How it was scored

Same as 2 November: a finding **points at** a known issue when it names the same file and a line inside that issue's range, give or take 3 lines ([location-score.cjs](../../aacr/location-score.cjs)). The comparison file is `benchmarks/aacr/codex-status.v2.json`, the 28 October run. It reproduces the 52 shared pull requests reported on 2 November exactly. This is a rough proxy: a finding on the right lines can describe a different problem, and a correct finding a few lines away is missed.

## Limits and next steps

- **Location matching is not a semantic judgment.** Run the AI judging step, or have a person check a sample, before quoting these numbers externally.
- The 28 October headline (31 of 360 bugs) used AI judging and is not directly comparable.
- No independent human review has been done.
- Checkmate, laravel and langflow fail the same way every time; finding out why would recover 3 more reviews.
