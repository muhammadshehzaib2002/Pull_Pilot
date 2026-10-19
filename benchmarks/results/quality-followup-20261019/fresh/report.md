# PullPilot review-quality benchmark

Run: `7534da2b-4946-4c5f-930d-8c2c598d5185`

Mode: **live**

Corpus SHA-256: `7b0329209aee6c3e9686470387fb1634699394be4b634bcd3761196d1b59023b`

Reviewer: Codex source/contract audit; independent human adjudication pending

This is a review-core benchmark, not a deployed GitHub/queue throughput test. See run.json for provider/model, exact scope, errors, token usage and pricing provenance.

**Failed reviews have unknown defect/noise outcomes. Their empty results do not establish safe controls or reduced noise.**

| Metric | Result |
| --- | --- |
| Planned / attempted / unattempted reviews | 4 / 4 / 0 |
| Distinct cases / known bugs | 4 / 2 |
| Case attempts, including repetitions | 4 |
| Successful / failed | 3 / 1 |
| Known bug detections / opportunities, including repetitions | 1 / 2 |
| Recall (failed cases remain in denominator) | 50.0% |
| Precision (adjudicated bug comments) | 100.0% |
| Precision with duplicate noise | 100.0% |
| Incorrect / duplicate / non-bug comments | 0 / 0 / 0 |
| Pending comments | 0 |
| Fixed-control attempts with incorrect comments | 0 / 2 |
| Median / p95 successful case duration | 2891.5 / 2948.7 ms |
| Estimated API cost, USD | unavailable (not zero) |

| Category | Known bugs | Detected | Incorrect comments | Recall |
| --- | --- | --- | --- | --- |
| concurrency | 1 | 0 | 0 | 0.0% |
| configuration | 1 | 1 | 0 | 100.0% |

## Interpretation

Scanners are not expected to detect general logic or cross-file contract bugs. Historical cases reverse selected source changes from public merged fixes; they are not original bug-introducing PRs. Forward fixes are target-regression controls, not guarantees of globally clean code. Authored pairs are deliberately small and are not representative production traffic. Public fixes may have appeared in model training. Results must be reported separately by family.

Adjudication uses the concrete trigger and relevant code. Keyword matches are only suggestions. Unmatched comments remain pending until judged. False means an incorrect or unsupported bug claim; valid optional/style/test advice is counted separately as non-bug. New valid defects are separate additional true positives, not extra recall. An empty prediction set has unavailable precision. Reported model costs are estimates from supplied rates, not an invoice. Repetitions of the same case are not independent new bugs; inspect per-repetition metrics in report.json. This small convenience sample does not establish production accuracy or a statistically significant competitor advantage.

CodeRabbit: not run; no authenticated comparison runner/repository configured. Never infer competitor accuracy from an absent result.

## Source PRs

- [sindresorhus/p-map#40](https://github.com/sindresorhus/p-map/pull/40) — base `9e11914dff5c62171d2580e080c8350fe9029945`, head `fd0bb09afe06071cfdc06ff998d52052dc9f7d07`
- [sindresorhus/p-retry#82](https://github.com/sindresorhus/p-retry/pull/82) — base `21a22dd094a54e0c364ddd4bcb91c2f88e2dd03c`, head `a542421df89ce123939a2fa9a0cc367eda0330a6`
