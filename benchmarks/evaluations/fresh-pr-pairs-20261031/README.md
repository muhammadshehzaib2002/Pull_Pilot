# Fresh public-PR paired baseline - 2026-10-31

**All 20 reviews completed. Ten fixed controls produced no findings.**

The reviewer returned source-supported confirmed findings on eight buggy changes; the other two buggy changes produced only possible findings. This is a case-warning count, not an exact-target recall score. Strict matching below keeps the expected consequence separate from related valid defects.

## Results

| Measure | Result |
| --- | ---: |
| Bug reconstructions / fixed controls | 10 / 10 |
| Completed / failed / unattempted reviews | 20 / 0 / 0 |
| Buggy changes with confirmed supported findings | 8 / 10 |
| Buggy changes with only possible findings | 2 / 10 |
| Strict predeclared target consequences confirmed | 6 / 10 |
| Strict target consequences possible only | 2 / 10 |
| Strict security target consequences not explicitly reported | 2 / 10 |
| Fixed controls with confirmed or possible warnings | 0 / 10 |
| Source-assessed confirmed incorrect findings | 0 |
| Confirmed supported finding occurrences / possible candidates | 12 / 3 |
| Median review time: bugs / fixed controls | 31.78 s / 7.83 s |
| p95 review time: bugs / fixed controls | 68.01 s / 18.25 s |
| Confirmed model sessions | 30 |
| Recorded input / output tokens | 663,727 / 13,065 |
| Saved-answer groups reproduced offline | 20 / 20 |

The live review run took about eight minutes. API dollar cost is unknown; the existing Codex subscription was used with API-key fallback disabled. Every dispatch remained below the frozen 80% allowance buffer. No failed or uncertain request was repeated.

## Per-pair result

| Public fix | Bug reconstruction | Confirmed / possible findings | Fixed control |
| --- | --- | ---: | --- |
| [pallets/werkzeug#3238](https://github.com/pallets/werkzeug/pull/3238) | Expected target confirmed | 1 / 0 | No findings |
| [urllib3/urllib3#5126](https://github.com/urllib3/urllib3/pull/5126) | Related defects confirmed; expected security consequence not explicit | 2 / 1 | No findings |
| [urllib3/urllib3#5083](https://github.com/urllib3/urllib3/pull/5083) | Expected target confirmed | 2 / 0 | No findings |
| [fastify/fast-json-stringify#899](https://github.com/fastify/fast-json-stringify/pull/899) | Related defects confirmed; expected security consequence not explicit | 2 / 0 | No findings |
| [fastify/fast-json-stringify#904](https://github.com/fastify/fast-json-stringify/pull/904) | Expected target confirmed | 1 / 0 | No findings |
| [go-playground/validator#1660](https://github.com/go-playground/validator/pull/1660) | Expected target possible only | 0 / 1 | No findings |
| [go-playground/validator#1646](https://github.com/go-playground/validator/pull/1646) | Expected target confirmed | 2 / 0 | No findings |
| [golang-jwt/jwt#509](https://github.com/golang-jwt/jwt/pull/509) | Expected target confirmed | 1 / 0 | No findings |
| [golang-jwt/jwt#511](https://github.com/golang-jwt/jwt/pull/511) | Expected target confirmed | 1 / 0 | No findings |
| [date-fns/date-fns#4179](https://github.com/date-fns/date-fns/pull/4179) | Expected target possible only | 0 / 1 | No findings |

## What the counts mean

- ULID overflow and Austrian month parsing were both spotted, but the verifier retained them as possible because integration/registration source was omitted from these benchmark inputs. The locale registration exists in the full frozen file but the older excerpt recipe did not include it. These results do not establish that hosted production discovery has the same omissions.
- The shared serializer-options reconstruction produced valid BigInt serialization failures caused by leaked options, but did not explicitly describe the expected password/hidden-field exposure.
- The proxy redirect reconstruction produced valid stale-Host and headers=None failures. A possible finding also identified credential stripping on same-origin proxy redirects. It did not explicitly describe credential retention when redirecting to the proxy origin.
- Related valid findings are preserved and credited as real findings, but receive no strict match credit for those two predeclared security consequences. Warnings on fixed controls would be individually judged, not automatically called false.
- One JWT audience finding is summary-only because its regression removes a guard without an added inline anchor. It is still a reported defect, not a failed review.

## Frozen setup

Tested repository commit: `7ca709f719556f24ca0f2cd2ee3e5d6e2c00ab13`; model `gpt-6.1-sol`, medium reasoning, finding verification and language packs on. Additional search, native investigation, scanners, native agent tools, repository execution and GitHub posting were off. No reviewer or prompt changes were made during this run.

The ten merged public fixes provide selected implementation changes: each bug input reverses the fix, while its control applies the forward fix. These are reconstructed regressions, not ten original bug-introducing PRs or ten globally bug-free upstream projects. Titles, changelogs, regression-test patches, case labels, expected targets and provenance were withheld from review prompts.

The PR URLs were absent from 791 checked prior benchmark artifacts and dataset inventories. This does not rule out model-training exposure or unindexed private history. One observation per variant, six repositories and provisional AI-assisted source judging do not support a general production accuracy or false-warning-rate claim. Upstream code/test suites were inspected as text, not executed.

[protocol.json](protocol.json) records the selection and source pins. [report.json](report.json) contains all outcomes, findings, numeric usage and scope limits. [finding-assessments.json](finding-assessments.json) records the source-based target/related distinctions. [replay.json](replay.json) binds the zero-inference saved-answer replay.

Private source, plans, model receipts, raw responses and the frozen runner remain in `.benchmark-runs/fresh-pr-pairs-20261031-v1/`. A fresh clone needs those private inputs to reproduce inference; the public artifacts retain hashes and source locations.

## Next measurement step

First correct input fidelity: compare the benchmark excerpt recipe with the current production context selector and supply necessary bindings/callers when available. Keep this original result intact. Use a separately frozen comparison to test whether fuller context resolves verification uncertainty and whether security consequences are stated. This baseline does not justify adding another broad model pass by default.

[context-diagnostics.json](context-diagnostics.json) checks the omitted ULID and
locale bindings against the actual rendered inputs with zero model calls. The
locale registration would be supplied by the current standalone changed-source
helper, identifying a benchmark-excerpt issue. This isolated comparison does not
test the hosted discovery pipeline. Additional ULID caller source was checked
only for evaluation and was never added to the frozen review inputs.
