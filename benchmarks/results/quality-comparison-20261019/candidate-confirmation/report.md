# PullPilot review-quality benchmark

Run: `2d3ef662-00f9-40cb-ae80-e47c749811f0`

Mode: **live**

Corpus SHA-256: `5df98f9e52cad06fadef823d47ba69437be94c0341dfc343b3c5e75c4369e88d`

Reviewer: Codex source/contract audit; independent human adjudication pending

This is a review-core benchmark, not a deployed GitHub/queue throughput test. See run.json for provider/model, exact scope, errors, token usage and pricing provenance.

**NO SUCCESSFUL AI REVIEWS: Model accuracy and noise cannot be assessed. Failure-inclusive recall records operational non-delivery; empty failed results are not clean controls.**

| Metric | Result |
| --- | --- |
| Planned / attempted / unattempted reviews | 4 / 4 / 0 |
| Distinct cases / known bugs | 4 / 2 |
| Case attempts, including repetitions | 4 |
| Successful / failed | 0 / 4 |
| Known bug detections / opportunities, including repetitions | 0 / 2 |
| Recall (failed cases remain in denominator) | 0.0% |
| Precision (adjudicated bug comments) | unavailable |
| Precision with duplicate noise | unavailable |
| Incorrect / duplicate / non-bug comments | 0 / 0 / 0 |
| Pending comments | 0 |
| Fixed-control attempts with incorrect comments | 0 / 2 |
| Median / p95 successful case duration | N/A / N/A ms |
| Estimated API cost, USD | unavailable (not zero) |

| Category | Known bugs | Detected | Incorrect comments | Recall |
| --- | --- | --- | --- | --- |
| resource-management | 1 | 0 | 0 | 0.0% |
| configuration | 1 | 0 | 0 | 0.0% |

## Interpretation

Scanners are not expected to detect general logic or cross-file contract bugs. Historical cases reverse selected source changes from public merged fixes; they are not original bug-introducing PRs. Forward fixes are target-regression controls, not guarantees of globally clean code. Authored pairs are deliberately small and are not representative production traffic. Public fixes may have appeared in model training. Results must be reported separately by family.

Adjudication uses the concrete trigger and relevant code. Keyword matches are only suggestions. Unmatched comments remain pending until judged. False means an incorrect or unsupported bug claim; valid optional/style/test advice is counted separately as non-bug. New valid defects are separate additional true positives, not extra recall. An empty prediction set has unavailable precision. Reported model costs are estimates from supplied rates, not an invoice. Repetitions of the same case are not independent new bugs; inspect per-repetition metrics in report.json. This small convenience sample does not establish production accuracy or a statistically significant competitor advantage.

CodeRabbit: not run; no authenticated comparison runner/repository configured. Never infer competitor accuracy from an absent result.

## Source PRs

- [sindresorhus/p-map#91](https://github.com/sindresorhus/p-map/pull/91) — base `3ada5f36632aca8df860c376856270b6d2ba2de8`, head `e32bfb51ddd9b4729fb3cb67aa6ebe2ed1fad732`
- [sindresorhus/ky#880](https://github.com/sindresorhus/ky/pull/880) — base `294fe63be57d73bda18194b7e23ab7225c054643`, head `e22943f7dacf64beec1efb1958604424f07dd4b4`
