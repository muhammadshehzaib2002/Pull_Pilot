# PullPilot review-quality benchmark

Run: `dc144112-23eb-4dbf-a42e-afd1f5fd0a07`

Mode: **live**

Corpus SHA-256: `3d69c94a89ae38fd487acf5dd618b2bfe566ecf223aa76a50a073a06704288ba`

Reviewer: Codex-assisted source and Go runtime audit; independent human validation pending

This is a review-core benchmark, not a deployed GitHub/queue throughput test. See run.json for provider/model, exact scope, errors, token usage and pricing provenance.

**PARTIAL RUN: 4 selected reviews were not attempted. Accuracy metrics describe recorded attempts only.**

**Failed reviews have unknown defect/noise outcomes. Their empty results do not establish safe controls or reduced noise.**

| Metric | Result |
| --- | --- |
| Planned / attempted / unattempted reviews | 6 / 2 / 4 |
| Distinct cases / known bugs | 2 / 1 |
| Case attempts, including repetitions | 2 |
| Successful / failed | 1 / 1 |
| Known bug detections / opportunities, including repetitions | 0 / 1 |
| Recall (failed cases remain in denominator) | 0.0% |
| Precision (adjudicated bug comments) | 0.0% |
| Precision with duplicate noise | 0.0% |
| Incorrect / duplicate / non-bug comments | 1 / 0 / 0 |
| Pending comments | 0 |
| Fixed-control attempts with incorrect comments | 0 / 1 |
| Median / p95 successful case duration | 10407.8 / 10407.8 ms |
| Estimated API cost, USD | unavailable (not zero) |

| Category | Known bugs | Detected | Incorrect comments | Recall |
| --- | --- | --- | --- | --- |
| correctness | 1 | 0 | 1 | 0.0% |
| security | 0 | 0 | 0 | unavailable |

## Interpretation

Scanners are not expected to detect general logic or cross-file contract bugs. Historical cases reverse selected source changes from public merged fixes; they are not original bug-introducing PRs. Forward fixes are target-regression controls, not guarantees of globally clean code. Authored pairs are deliberately small and are not representative production traffic. Public fixes may have appeared in model training. Results must be reported separately by family.

Adjudication uses the concrete trigger and relevant code. Keyword matches are only suggestions. Unmatched comments remain pending until judged. False means an incorrect or unsupported bug claim; valid optional/style/test advice is counted separately as non-bug. New valid defects are separate additional true positives, not extra recall. An empty prediction set has unavailable precision. Reported model costs are estimates from supplied rates, not an invoice. Repetitions of the same case are not independent new bugs; inspect per-repetition metrics in report.json. This small convenience sample does not establish production accuracy or a statistically significant competitor advantage.

CodeRabbit: not run; no authenticated comparison runner/repository configured. Never infer competitor accuracy from an absent result.

## Source PRs
