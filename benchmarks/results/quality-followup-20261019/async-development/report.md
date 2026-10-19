# PullPilot review-quality benchmark

Run: `278c6a6e-2f45-4c07-a60a-a879e808c253`

Mode: **live**

Corpus SHA-256: `11222cbe5c1a6a0ef5dc0734b6e86f756b3d91d32445a2ebfdfe779e6af96733`

Reviewer: Codex source/contract audit; independent human adjudication pending

This is a review-core benchmark, not a deployed GitHub/queue throughput test. See run.json for provider/model, exact scope, errors, token usage and pricing provenance.

**Failed reviews have unknown defect/noise outcomes. Their empty results do not establish safe controls or reduced noise.**

| Metric | Result |
| --- | --- |
| Planned / attempted / unattempted reviews | 2 / 2 / 0 |
| Distinct cases / known bugs | 2 / 1 |
| Case attempts, including repetitions | 2 |
| Successful / failed | 1 / 1 |
| Known bug detections / opportunities, including repetitions | 0 / 1 |
| Recall (failed cases remain in denominator) | 0.0% |
| Precision (adjudicated bug comments) | unavailable |
| Precision with duplicate noise | unavailable |
| Incorrect / duplicate / non-bug comments | 0 / 0 / 0 |
| Pending comments | 0 |
| Fixed-control attempts with incorrect comments | 0 / 1 |
| Median / p95 successful case duration | 1635.5 / 1635.5 ms |
| Estimated API cost, USD | unavailable (not zero) |

| Category | Known bugs | Detected | Incorrect comments | Recall |
| --- | --- | --- | --- | --- |
| async-ordering | 1 | 0 | 0 | 0.0% |

## Interpretation

Scanners are not expected to detect general logic or cross-file contract bugs. Historical cases reverse selected source changes from public merged fixes; they are not original bug-introducing PRs. Forward fixes are target-regression controls, not guarantees of globally clean code. Authored pairs are deliberately small and are not representative production traffic. Public fixes may have appeared in model training. Results must be reported separately by family.

Adjudication uses the concrete trigger and relevant code. Keyword matches are only suggestions. Unmatched comments remain pending until judged. False means an incorrect or unsupported bug claim; valid optional/style/test advice is counted separately as non-bug. New valid defects are separate additional true positives, not extra recall. An empty prediction set has unavailable precision. Reported model costs are estimates from supplied rates, not an invoice. Repetitions of the same case are not independent new bugs; inspect per-repetition metrics in report.json. This small convenience sample does not establish production accuracy or a statistically significant competitor advantage.

CodeRabbit: not run; no authenticated comparison runner/repository configured. Never infer competitor accuracy from an absent result.

## Source PRs

- [sindresorhus/p-map#88](https://github.com/sindresorhus/p-map/pull/88) — base `65aaa8f4d7e757a5254a146c4c39403efa9e2139`, head `31b74ff77debdebd9e3f14464b534ff665e1bd83`
