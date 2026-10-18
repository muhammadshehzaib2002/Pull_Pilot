# PullPilot review-quality benchmark

Run: `9a982b2b-6ed9-42da-8276-141a3d32a7ad`  
Mode: **live**  
Corpus SHA-256: `6cb30d14b11c3ad108f7d78ac46f213d50292407ce81c63a64f32b08ee754a1b`  
Reviewer: Codex source/API audit; owner independent review pending

This is a review-core benchmark, not a deployed GitHub/queue throughput test. See run.json for provider/model, exact scope, errors, token usage and pricing provenance.

| Metric | Result |
| --- | --- |
| Planned / attempted / unattempted reviews | 6 / 6 / 0 |
| Distinct cases / known bugs | 6 / 3 |
| Case attempts, including repetitions | 6 |
| Successful / failed | 5 / 1 |
| Known bug detections / opportunities, including repetitions | 2 / 3 |
| Recall (failed cases remain in denominator) | 66.7% |
| Precision (adjudicated bug comments) | 100.0% |
| Precision with duplicate noise | 100.0% |
| Incorrect / duplicate / non-bug comments | 0 / 0 / 0 |
| Pending comments | 0 |
| Fixed-control attempts with incorrect comments | 0 / 3 |
| Median / p95 successful case duration | 4091.8 / 4371.6 ms |
| Estimated API cost, USD | unavailable (not zero) |

| Category | Known bugs | Detected | Incorrect comments | Recall |
| --- | --- | --- | --- | --- |
| correctness | 1 | 1 | 0 | 100.0% |
| async-ordering | 1 | 0 | 0 | 0.0% |
| configuration | 1 | 1 | 0 | 100.0% |

## Interpretation

Scanners are not expected to detect general logic or cross-file contract bugs. Historical cases reverse selected source changes from public merged fixes; they are not original bug-introducing PRs. Forward fixes are target-regression controls, not guarantees of globally clean code. Authored pairs are deliberately small and are not representative production traffic. Public fixes may have appeared in model training. Results must be reported separately by family.

Adjudication uses the concrete trigger and relevant code. Keyword matches are only suggestions. Unmatched comments remain pending until judged. False means an incorrect or unsupported bug claim; valid optional/style/test advice is counted separately as non-bug. New valid defects are separate additional true positives, not extra recall. An empty prediction set has unavailable precision. Reported model costs are estimates from supplied rates, not an invoice. Repetitions of the same case are not independent new bugs; inspect per-repetition metrics in report.json. This small convenience sample does not establish production accuracy or a statistically significant competitor advantage.

CodeRabbit: not run; no authenticated comparison runner/repository configured. Never infer competitor accuracy from an absent result.

## Source PRs

- [sindresorhus/p-limit#108](https://github.com/sindresorhus/p-limit/pull/108) — base `42599ebbbb1228a5bdab381fcf8f4ac20eb8d551`, head `1183b5d50a21a3b5825bdf111341552d3de35701`
- [sindresorhus/p-map#88](https://github.com/sindresorhus/p-map/pull/88) — base `65aaa8f4d7e757a5254a146c4c39403efa9e2139`, head `31b74ff77debdebd9e3f14464b534ff665e1bd83`
- [sindresorhus/ky#867](https://github.com/sindresorhus/ky/pull/867) — base `61d6d66d27911001b9b4d57ab93139f9ad61384b`, head `61b90ed1cab2756b095facc5b3c7ccac9bc5f487`
