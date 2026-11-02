# Follow-up: give the reviewer the missing code - 31 October 2026, run 2 November 2026

**With the missing code supplied, Pull Pilot clearly found the bug we were checking for in 8 of 10 buggy examples, up from 6. It still gave no warnings on the 10 fixed examples. One more bug was found and confirmed, then lost to a validation rule in Pull Pilot itself. That rule is now fixed.**

## Results

| Result on the 10 buggy examples | Before (31 Oct) | Now (2 Nov) |
| --- | ---: | ---: |
| Clearly found the bug we were checking for | 6 | 8 |
| Spotted the bug, but could only mark it possible | 2 | 0 |
| Found and confirmed the bug, but the review was then discarded | 0 | 1 |
| Found related problems, but not the expected security consequence | 2 | 1 |

On all 10 fixed examples there were **no warnings**, confirmed or possible.

What changed for the four repaired pairs:

- **ULID check (validator #1660).** This was possible before. It is now confirmed, and the review names the exact problem: identifiers whose first character is above 7 overflow 128 bits but are accepted.
- **JSON output (fast-json-stringify #899).** The review now explains the expected risk: a leftover setting makes a later serializer bypass its schema and return properties the schema would drop.
- **Austrian month name (date-fns #4179).** The reviewer found the "Jänner" bug and the verifier confirmed it. Pull Pilot then rejected the whole review. The verifier had cited the Austrian locale file, which was shown as surrounding code, but labelled it as the changed version. The tested reviewer treated that as citing code it was never shown. Commit `c27b9aa` fixes this. Replaying the saved answers through the fixed code confirms the bug, with zero new AI calls. A fresh live review at the fixed commit is still pending.
- **Proxy redirect (urllib3 #5126).** Still not caught. The review found real redirect problems: headers stripped on same-origin redirects, a stale Host header, and a crash when headers are `None`. It still did not report the expected risk, which is credentials being kept on a redirect to the proxy origin.

The other six buggy examples were found again, as in the first run.

Every finding was compared with the predeclared target, trigger and consequence. This comparison was AI-assisted. Each finding has not yet been checked line by line against the source, and no human has independently reviewed the results. The full per-case list is in [results.json](results.json).

## How this run was done

The original private inputs were not available on the machine used. They were rebuilt from the pinned public sources:

- All 25 pinned upstream files matched their recorded fingerprints.
- The rebuilt reviewer snapshot matched the original `0c486dc…`.
- All 20 entries of the committed [visibility.json](visibility.json) were reproduced exactly: group id, supplied excerpts, line ranges, excerpt hashes and prompt size. So the reviewer was shown the same code.
- The wording of one 38-byte header label on context files is not recorded anywhere. An equal-length label was used, so prompt sizes match, but the per-case input hashes do not.

The reviewer stopped before any session once usage reached 70%. Usage never came close. One request failed with a general Codex error after recording zero usage. The 12 reviews that had not reached the model then ran as a second batch with identical inputs. No review that reached the model was repeated.

| Measurement | Result |
| --- | ---: |
| Reviews finished / failed | 19 / 1 |
| Model sessions | 31 (30 completed) |
| Input / output tokens | 617,963 / 12,707 |
| Middle review time for buggy / fixed examples | 41.9 / 10.5 seconds |
| Confirmed / possible findings | 14 / 0 |

Model `gpt-6.1-sol`, medium reasoning, reviewer frozen at `7ca709f`, finding verification on, built-in rules on, ChatGPT subscription, no API-key fallback.

## What changed in the inputs

We added code needed to follow the four cases that were not fully successful:

| Example | Code added to the test input |
| --- | --- |
| Identifier validation (ULID) | The regex connection, the registered validator, its caller and the helper that checks a value. |
| Austrian month name | The connection between the month pattern and the public month matcher. |
| JSON output | More of the code that decides which object fields appear in the output. |
| Proxy redirect | The proxy's connection selection, its setup and the request path that uses it. |

The same additions were made to each buggy/fixed pair, which changes 8 review inputs and leaves the other 12 unchanged. The model, product code, prompts, rules, diffs and grouping all stayed the same. The reviewer received source code only, without the expected answers.

## Limits

- This reused cases we had already inspected. It is not a test of unseen bugs.
- It covers ten pairs from six repositories, with one run each. It does not support a general accuracy claim.
- The date-fns recovery is an offline replay at `c27b9aa`, not a new live review.
- The [original results](../fresh-pr-pairs-20261031/README.md) are kept unchanged for comparison.

## Running it again

The [runner](../../paired-context-followup.cjs) needs the private inputs under `.benchmark-runs/`. It refuses to repeat an existing live attempt, so use a fresh output directory:

```bash
node benchmarks/paired-context-followup.cjs prepare --baseline .benchmark-runs/fresh-pr-pairs-20261031-v1 --extra .benchmark-runs/paired-context-followup-20261031-v1/extra-source.private.json --out .benchmark-runs/paired-context-followup-new
node benchmarks/paired-context-followup.cjs live --out .benchmark-runs/paired-context-followup-new --codex codex
```

- [Per-case results](results.json)
- [Run status](execution-status.json)
- [Prepared test settings and source fingerprints](protocol.json)
- [Checks of the code visible to the reviewer](visibility.json)
- [Old-answer compatibility check](compatibility.json)
