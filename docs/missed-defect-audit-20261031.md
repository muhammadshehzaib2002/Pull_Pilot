# First recall improvement: audit the suspected misses

The first step is a source-backed audit of **20 unmatched security references**
from the historical completed-review cohort. This is a development diagnosis,
not a new model run, a holdout, independent human verification or an accuracy
improvement. It changes neither model prompts nor production review behavior.

**Current-version retest:** a separate fresh check of commit `c78059f` reported
both supported target bugs, and the product's finding verifier confirmed them.
The four completed review groups also reproduced from saved answers offline.
See [the two-case results](../benchmarks/evaluations/current-version-two-case-20261031/README.md)
for the model, settings, source receipts and limits. The historical counts below
remain unchanged; this is not a general accuracy or deployed-website claim.

## Source assessment

| Outcome | Reference comments |
| --- | ---: |
| Supported distinct introduced defects | 2 |
| Duplicate references to the same supported defect | 2 |
| Non-actionable as introduced-defect claims | 11 |
| Unverifiable with the frozen source/contracts | 5 |

The supported occurrences are service-lifetime authentication-state reuse in
Cline and an added credential-bearing connection debug log in WaveTerm. The
log assessment concerns the additional sink; the existing full-command log was
already unsafe. It does not establish who could access either log. Both are
provisional Codex-assisted source assessments.

The three Cline references describe one defect. RagFlow's scalar quoting was
already unsafe before the change. SDL's zero-length-buffer concern assumes a
future caller rather than its shown stack-buffer call. The Cargo.lock reference
targets an explicitly skipped file and does not establish dependency kind.
Filament's claim depends on a missing framework helper contract. The Valkey
reviewer reported a concrete comma-expression/format-string regression despite
not matching the reference's different rationale. Nonmatching is not silence.

All decisions, coordinates, source hashes and file coverage are in the
[audit report](../benchmarks/evaluations/missed-defect-audit-20261031/README.md)
and [evidence](../benchmarks/evaluations/missed-defect-audit-20261031/audit.json).
Published artifacts omit full third-party source, reference text and prompts.

## Current status and remaining measurement

Both supported detection targets are **DETECTED_IN_LATEST_RETEST** in the
[current case-status list](../benchmarks/current-status.json). The 2026-10-31
retest exercised the same original PRs with the current shared review pipeline.
The earlier audit is historical evidence, not a current unresolved-bug list.
Reopen a target when a new failing run or relevant regression provides evidence.

Both supported occurrences have added anchors in files recorded as reviewed.
This rules out an entirely skipped target file, but does **not** prove all
necessary evidence reached the model or identify a cognitive cause. That
historical fixed-context adapter did not run native investigation, finding
verification, hosted scanners, queues or GitHub delivery. Those stages cannot
be blamed for these particular misses.

The later Cline citation failure was a different run. Its exact-answer recovery
is already implemented and measured in the
[earlier follow-up](review-recall-improvement-20261029.md). This audit takes no
credit for that fix and does not assume the current reviewer still misses it.

The targeted retest is complete. Remaining work is broader evaluation with new
unseen defects and clean controls, plus checking other providers or deployment
configurations when relevant. The two successful cases alone do not establish
full-cohort recall or false-warning rates. Freeze the reviewer, model, inputs
and budget for each comparison. Reviewed development cases cannot become a
holdout after being used to design a fix. There is no current failed observation
here that justifies implementing another nonce/logging fix.

The evidence does not justify enabling another broad pass by default. The earlier
additional-review experiment showed no recall gain. A retrieval or reasoning
change needs its own comparison before claiming better detection.

## Implemented measurement fixes

- Rejected, undecided, unevaluated and additional-only findings cannot earn
  reference-match credit from stale imported reference IDs. Supported matched
  and duplicate findings retain their credit.
- Category reports disclose reviewed/skipped/failed/pending/unknown reference
  **file** coverage. Raw denominators remain unchanged.
- The offline audit binds the pinned dataset, historical run, adjudication report,
  snapshot objects and annotations. Exact citations are checked; duplicates must
  name an earlier supported occurrence in the same PR. Unknown causes stay unknown.
- Fresh output directories are required. Historical predictions, judgments and
  published reports are preserved. No model session, API key, network request,
  customer code execution, deployment or publication is needed.

## Reproduce

The private source store and historical run must exist locally. A fresh clone
contains the sanitized audit and annotations, not the private source bodies.
Missing source causes failure instead of a network fetch or model call.

```powershell
npm.cmd run benchmark:aacr:audit-misses -- --run .benchmark-runs/aacr-codex-live-v7/codex-run.json --annotations benchmarks/aacr/missed-defect-audit-20261031.json --out .benchmark-runs/missed-defect-audit-replay-20261031
```

Selection is the first 20 unmatched security references in the frozen completed
coverage order. Duplicates and ignored-file references stay in the sample.
Existing supported semantic matches determine unmatched status; proximity never
creates a match. This convenience sample does not represent every language,
correctness defect or customer PR.

```powershell
node --test benchmarks/aacr/category-report.test.cjs benchmarks/aacr/missed-defect-audit.test.cjs benchmarks/aacr/recall-artifact.test.cjs
```

The category-report command accepts its existing dataset/status/coverage inputs.
Write new reports to a fresh output directory. Comparing reports from the same
saved data checks measurement behavior, not model detection improvements.

## Validation

The 20 source assessments replayed against the checksum-pinned local dataset and
historical snapshot objects with zero model calls. The historical category
report's nine existing fields reproduced unchanged, including 31/360 raw defect
matches. New coverage receipts identify 586 references on reviewed files and
one on a skipped file. That coverage describes file selection, not line-level
evidence completeness or defect validity. Focused regression and existing
published-artifact checks pass; no backend/API changes or deployment are included.
