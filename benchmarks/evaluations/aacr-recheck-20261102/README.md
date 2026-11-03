# Alibaba benchmark re-check - 2 November 2026

**On the same pull requests, today's Pull Pilot pointed at almost twice as many known bugs as the 28 October version: 30 of 193, up from 17. It pointed at three times as many security bugs: 6 of 21, up from 2. This is a partial run scored by location, not a final accuracy figure.**

## What we compared

We used the same 106 pull requests from Alibaba's public AACR benchmark as the 28 October run. Today's reviewer is commit `c27b9aa` with model `gpt-6.1-sol`, and the finding double-check (verification) is on, as it is in the product.

The run stopped at the usage limit after 75 of the 106 pull requests. 71 reviews completed. Of the 52 pull requests that **both** runs completed, the old and new results were scored the same way:

| On the same 52 pull requests | 28 Oct | 2 Nov |
| --- | ---: | ---: |
| Known real bugs pointed at (defects, security, performance) | 17 of 193 (8.8%) | **30 of 193 (15.5%)** |
| Of those, written by people rather than AI tools | 6 of 34 | 7 of 34 |
| Security bugs pointed at | 2 of 21 | **6 of 21** |
| Reviews that reported nothing | 26 | 24 |
| Findings reported | 31 | 47 |
| Findings that sit on a known issue's lines | 21 | 32 |

Of today's 47 findings, 8 are **worth a look** (possible) rather than confirmed. Counting confirmed findings only, today's run pointed at 23 of 193 bugs and 4 of 21 security bugs. That is still more than the old run.

Across all 71 reviews that completed today, Pull Pilot pointed at 49 of 296 known real bugs (16.6%) and 11 of 29 security bugs.

## How it was scored

A finding counts as **pointing at** a known issue when it names the same file and a line inside that issue's range, give or take 3 lines. This check needs no AI and treats both runs identically. It is still a rough proxy:

- A finding on the right lines can describe a different problem.
- A correct finding a few lines away is not counted.

The 28 October headline of 31 of 360 bugs used AI judging over the whole cohort, so it is not directly comparable with these numbers. AI judging of today's findings has not been run.

## What else changed

- 19 pull requests that failed in the old run now complete. 3 that completed before did not complete this time.
- The double-check looked at 85 findings. It confirmed 70, marked 15 as worth a look, and rejected none.
- 2 reviews failed Pull Pilot's own answer check, and these are not repeated. 1 review was cut short partway through. 1 was waiting when the usage stop hit. 31 were not attempted.

## Run details

| Measurement | Result |
| --- | ---: |
| Pull requests attempted / completed / not attempted | 75 / 71 / 31 |
| Model sessions | 181 |
| Input / output tokens | 5,436,558 / 77,368 |
| Findings (confirmed + worth a look) | 85 (70 + 15) |

The runner stopped before each new group of files once usage reached 70%, raised to 85% for the final batch. Of the 106 inputs, 71 are byte-identical to the 28 October run. The other 35 were re-prepared with today's preparation code. Full numbers are in [results.json](results.json). The scoring script is [location-score.cjs](../../aacr/location-score.cjs).

## Limits and next steps

- **Finished on 3 November.** The 31 remaining pull requests and the 4 that failed were reviewed in a separate run; see the [completed re-check](../aacr-recheck-completion-20261103/README.md). 103 of 106 now have results.
- **Location matching is not a semantic judgment.** Run the AI judging step, or have a person check a sample, before quoting these numbers externally.
- No independent human review has been done.
