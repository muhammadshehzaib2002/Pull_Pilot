# PullPilot review-quality benchmark

Run: `19d32a0c-188e-46b8-a130-3263bd57f4ab`

Mode: **live**

Corpus SHA-256: `180bde406d3f8108e6f9da601bbcf1daa08b22ac910aeda708d843d0c3e73520`

Reviewer: Codex source/contract audit; independent human adjudication pending

This is a review-core benchmark, not a deployed GitHub/queue throughput test. See run.json for provider/model, exact scope, errors, token usage and pricing provenance.

| Metric | Result |
| --- | --- |
| Planned / attempted / unattempted reviews | 4 / 4 / 0 |
| Distinct cases / known bugs | 4 / 2 |
| Case attempts, including repetitions | 4 |
| Successful / failed | 4 / 0 |
| Known bug detections / opportunities, including repetitions | 2 / 2 |
| Recall (failed cases remain in denominator) | 100.0% |
| Precision (adjudicated bug comments) | 50.0% |
| Precision with duplicate noise | 50.0% |
| Incorrect / duplicate / non-bug comments | 2 / 0 / 0 |
| Pending comments | 0 |
| Fixed-control attempts with incorrect comments | 2 / 2 |
| Median / p95 successful case duration | 3743.6 / 4202.2 ms |
| Estimated API cost, USD | unavailable (not zero) |

| Category | Known bugs | Detected | Incorrect comments | Recall |
| --- | --- | --- | --- | --- |
| concurrency | 2 | 2 | 2 | 100.0% |

## Interpretation

Scanners are not expected to detect general logic or cross-file contract bugs. Historical cases reverse selected source changes from public merged fixes; they are not original bug-introducing PRs. Forward fixes are target-regression controls, not guarantees of globally clean code. Authored pairs are deliberately small and are not representative production traffic. Public fixes may have appeared in model training. Results must be reported separately by family.

Adjudication uses the concrete trigger and relevant code. Keyword matches are only suggestions. Unmatched comments remain pending until judged. False means an incorrect or unsupported bug claim; valid optional/style/test advice is counted separately as non-bug. New valid defects are separate additional true positives, not extra recall. An empty prediction set has unavailable precision. Reported model costs are estimates from supplied rates, not an invoice. Repetitions of the same case are not independent new bugs; inspect per-repetition metrics in report.json. This small convenience sample does not establish production accuracy or a statistically significant competitor advantage.

CodeRabbit: not run; no authenticated comparison runner/repository configured. Never infer competitor accuracy from an absent result.

## Source PRs

- [sindresorhus/p-map#69](https://github.com/sindresorhus/p-map/pull/69) — base `8e08686e8fee59263ab9515286e4567b1860cc42`, head `f672a42edfc327db115b02215d534d77bfc4254f`
- [sindresorhus/p-map#77](https://github.com/sindresorhus/p-map/pull/77) — base `a38d5a7180ba9ecd6a02e37ec5cc6ae11f3433ac`, head `088f1a5035c3667ce77ec5dd90a97ffe608255a6`
