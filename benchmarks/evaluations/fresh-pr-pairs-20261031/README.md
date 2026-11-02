# Pull Pilot review test: what happened - 31 October 2026

**Pull Pilot clearly found the bug we were checking for in 6 of 10 buggy examples. It raised concerns in the other 4 too, but those results need more work. It gave no warnings on the 10 fixed examples.**

These examples came from other open-source projects. They test how well Pull Pilot reviews code. They are not bugs found inside Pull Pilot itself.

**Follow-up (2 November):** With the missing code supplied, [the follow-up](../paired-context-followup-20261031/README.md)
found the expected bug in 8 of 10 buggy examples, up from 6, with no warnings on
the fixed examples. The original results below remain unchanged.

## What we tested

We chose 10 public pull requests that fixed real bugs. For each one, we made two code-review examples:

- One undid the fix, bringing the known bug back.
- One applied the fix, so we could check whether Pull Pilot still complained.

That gave us 20 reviews. All 20 finished successfully. We used the same reviewer settings throughout and did not change the product or its prompts during the test.

These examples recreate the bugs using real fixes. They are not the original pull requests that first introduced those bugs. The fixed examples only cover the selected code; we are not saying the entire upstream projects are free of bugs.

## What Pull Pilot found

| Result on the 10 buggy examples | Count | What this means |
| --- | ---: | --- |
| Clearly found the bug we were checking for | 6 | Its report described the expected problem, and its verification step accepted it. |
| Spotted the expected bug, but could not confirm it | 2 | Its report said the issue was possible. Some surrounding code needed for confirmation was missing from the test input. |
| Found real problems, but did not explain the expected security risk | 2 | Its warnings were useful, but they did not describe the specific security consequence we wanted it to catch. |

On all 10 fixed examples, Pull Pilot gave **no warnings**, including no possible-bug warnings.

### Why the old wording said both "8" and "6"

Eight buggy examples received confirmed warnings about real problems. But only six received a confirmed explanation of the exact bug or security consequence we had chosen to test. The other two received warnings about related problems. We keep those counts separate so we do not overstate the result.

## What needs improvement

**Two reports needed more surrounding code.** One involved checking an identifier called a ULID. The other involved recognizing the Austrian month name "Jänner" (January). Pull Pilot noticed both problems, but its verification step could not confirm them from the code supplied in this test.

The month-name case exposed a problem with how this benchmark selected code excerpts: a helper in the current product would include the missing connection. That does not prove the deployed website supplies everything correctly, but it means we should fix the test input before calling this a product failure. The identifier case also needs more connected code. The [context check](context-diagnostics.json) records what was missing.

**Two reports needed to explain the security consequence more clearly:**

- In the JSON-output example, Pull Pilot found that settings leaked between separate uses and caused errors. It did not explicitly explain the expected risk: a password or another hidden field could appear in the output.
- In the proxy-redirect example, Pull Pilot found request-header problems. It did not explicitly explain the expected risk: login credentials could be kept on a redirected request when they should have been removed.

Our next step should be to supply the missing code and run a separate comparison. We should check whether that helps confirm the two uncertain cases and whether the reports explain the two security risks. We should keep this original result unchanged for comparison.

## Result for each example

Every fixed version below received no warnings.

| Public bug fix | Result on the version with the bug |
| --- | --- |
| [Werkzeug #3238](https://github.com/pallets/werkzeug/pull/3238) | Found the expected bug. |
| [urllib3 #5126](https://github.com/urllib3/urllib3/pull/5126) | Found related problems; did not explicitly describe the expected credential-handling risk. |
| [urllib3 #5083](https://github.com/urllib3/urllib3/pull/5083) | Found the expected bug. |
| [fast-json-stringify #899](https://github.com/fastify/fast-json-stringify/pull/899) | Found related problems; did not explicitly describe the expected hidden-data exposure. |
| [fast-json-stringify #904](https://github.com/fastify/fast-json-stringify/pull/904) | Found the expected bug. |
| [validator #1660](https://github.com/go-playground/validator/pull/1660) | Spotted the expected bug; marked it as possible because supporting code was missing. |
| [validator #1646](https://github.com/go-playground/validator/pull/1646) | Found the expected bug. |
| [JWT #509](https://github.com/golang-jwt/jwt/pull/509) | Found the expected bug. |
| [JWT #511](https://github.com/golang-jwt/jwt/pull/511) | Found the expected bug in the review summary. There was no suitable added line for an inline comment. |
| [date-fns #4179](https://github.com/date-fns/date-fns/pull/4179) | Spotted the expected bug; marked it as possible because supporting code was missing. |

Some examples produced more than one warning. Across the test, there were 12 confirmed warnings supported by our source check and 3 possible warnings. We did not find an incorrect confirmed warning in that check. The judging was AI-assisted and has not been independently checked by a human.

## What this test does and does not tell us

This is a useful small test of the current reviewer. It does **not** mean Pull Pilot has 60%, 80% or 100% accuracy across all projects. We tested only 10 bug/fix pairs from six repositories, once each. No warnings on these 10 fixed examples does not guarantee no false warnings on other pull requests.

The selected PR links were not found in 791 local benchmark files and dataset lists we checked. That does not prove the model had never seen this code during training or in other records. We checked the upstream code and test patches as text; we did not run those projects or their test suites. This was not a test of the deployed website or other AI providers.

## Time, usage and saved results

| Measurement | Result |
| --- | ---: |
| Reviews finished / failed / not attempted | 20 / 0 / 0 |
| Total live review time | About 8 minutes |
| Middle review time for buggy / fixed examples | 31.78 / 7.83 seconds |
| 95th-percentile review time for buggy / fixed examples | 68.01 / 18.25 seconds |
| Model sessions, including verification | 30 |
| Recorded input / output tokens | 663,727 / 13,065 |
| Saved review groups reproduced without new AI calls | 20 / 20 |

Tokens are the units used to measure how much text the model reads and writes. The 95th percentile describes the slower end of the review times. Replaying the saved answers checks that our software processes those answers consistently; it does not mean a new AI run is guaranteed to give identical answers.

The run used the existing Codex subscription. We do not have a dollar cost for it. API-key fallback was disabled, requests stayed below the preset 80% usage threshold, and no failed or uncertain request was repeated.

## Technical details and evidence

The tested version was commit `7ca709f719556f24ca0f2cd2ee3e5d6e2c00ab13`, using `gpt-6.1-sol` with medium reasoning. Finding verification and language packs were on. Additional search, native investigation, scanners, native agent tools, code execution and GitHub posting were off.

The reviewer was not given the answers: PR titles, changelogs, regression-test patches, case labels, expected bugs and source-history labels were kept out of its prompts.

- [Test setup and source versions](protocol.json)
- [Full results, warnings and usage numbers](report.json)
- [Why each warning was accepted or kept uncertain](finding-assessments.json)
- [Saved-answer replay check](replay.json)
- [Missing-code check](context-diagnostics.json)

Private source copies, plans, raw responses, run records and scripts remain in `.benchmark-runs/fresh-pr-pairs-20261031-v1/`. The public files contain source locations and fingerprints used to check file identity. A fresh clone would also need those private inputs to repeat the live AI run.
