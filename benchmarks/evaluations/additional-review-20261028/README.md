# Additional-defect search: capped Codex development comparison

All 20 reviews completed: ten frozen inputs in each variant. Both delivered all
ten labelled target bugs and returned no comments on the five correct controls.
The extra search added **zero candidates**. This panel therefore provides no
evidence of a recall improvement from an additional model request.

| Result | Baseline + verifier | Additional search + verifier |
| --- | ---: | ---: |
| Completed reviews | 10 / 10 | 10 / 10 |
| Labelled targets detected | 10 / 10 | 10 / 10 |
| Correct controls with false comments | 0 / 5 | 0 / 5 |
| Failed / unattempted | 0 / 0 | 0 / 0 |
| Overlapping comments on one frozen target | 1 | 1 |
| Median complete review time | 9.8 s | 19.0 s |
| p95 complete review time | 41.0 s | 50.6 s |

The additional pass remains **off by default**. It can be enabled with
`REVIEW_ADDITIONAL_REVIEW_ENABLED=true`, but this experiment does not justify
its extra usage and latency as a general default. The separate duplicate-filter
fix remains active: it preserves supported occurrences instead of merging them
solely because they use similar words. Its failing-before/passing-after offline
regressions establish that behavior independently of the model comparison.

## Inputs and protocol

The [plan](../additional-review-20261028-plan.json) was frozen privately before
the first model call. The panel combines the six previously inspected authored
multi-defect inputs with four newly authored tenant-ownership and stock-boundary
inputs: five two-target changes and five correct controls. Source, contracts,
labels and case identities are frozen separately; only source and contracts were
shown to the reviewer. This is authored development material, not an independent
holdout, a representative sample or a production accuracy estimate.

The requested model was `gpt-6.1-sol`, medium reasoning, through existing ChatGPT
Codex sign-in. Baseline and candidate used the same source, current duplicate
filter and verifier. Only the extra-search option differed. The deterministic
schedule varied which variant ran first across cases. Each call used a fresh
session, native tools disabled, no API-key fallback, and no credit operations.

There were **40 confirmed sessions**, below the frozen cap of 44. The adapter
checked both allowance windows before each dispatch and would stop at 80% used.
Private account snapshots remain outside this report. Reported usage totals were
565,348 input tokens and 12,978 output tokens. These are subscription observations,
not an invoice; monetary cost remains unknown. Durations include CLI startup and
allowance checks and are one stochastic observation per variant/input.

## Adjudication

Every delivered claim and remedy was inspected against its frozen before/after
source and contract. This is a Codex-assisted source audit, not independent human
validation. The new tenant and stock examples also have repository-authored runtime
proofs with safe controls. No downloaded/customer code was executed.

Each variant returned 11 comments. Ten receive unique target credit. Two login
state comments are supported but map to the same existing combined state-reuse
target (fixed-lifetime state and missing consumption). The second is conservatively
counted as a duplicate, rather than expanding ground truth after seeing results.
No unsupported comment was found in this audit. Duplicate-inclusive precision is
10/11; target recall is 10/10 on this small panel. Neither figure generalizes to
real PRs or establishes superiority over another model/tool.

The explicit [baseline labels](baseline-labels.json) and
[additional-pass labels](additional-labels.json) preserve finding IDs, target IDs
and source-based rationales. Keywords never assign correctness. Normalized runs
and reports preserve all attempts and unknown costs; [comparison.json](comparison.json)
contains numeric aggregates without personal allowance data.

## Final-code replay

Production source was held fixed during live dispatch. Afterward, two further
dedupe edge regressions were hardened: conflicting changed-source evidence must
override a fallback inline location, and different dotted fields on one line
must not collapse. All 20 saved review transcripts were then replayed through
the final pipeline with **zero model calls**, reproducing identical delivered
findings. [offline-replay.json](offline-replay.json) separately records live and
replay implementation hashes. This is transport/dedupe evidence, not another live
accuracy run. Prompts and original model predictions were not tuned or replaced.

## Remaining work

A new unused multi-defect real-PR cohort is needed to measure whether the extra
search helps when the baseline actually misses supported bugs. Preserve correct
controls, full failure denominators, independent adjudication, duplicate noise,
usage and latency. A ceiling result on obvious authored cases cannot establish
that the wider AACR misses have been solved.
