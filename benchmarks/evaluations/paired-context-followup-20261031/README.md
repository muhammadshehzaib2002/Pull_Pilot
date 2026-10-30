# Follow-up: give the reviewer the missing code - 31 October 2026

**The test inputs are corrected and all 20 reviews are prepared. The new AI reviews have not started because the subscription reached the benchmark's preset usage threshold. There is no new bug-detection score yet.**

## What changed

We added code needed to follow the four cases that were not fully successful:

| Example | Code added to the test input |
| --- | --- |
| Identifier validation (ULID) | The regex connection, the registered validator, its caller and the helper that checks a value. |
| Austrian month name | The connection between the month pattern and the public month matcher. |
| JSON output | More of the code that decides which object fields appear in the output. |
| Proxy redirect | The proxy's connection selection, its setup and the request path that uses it. |

We made the same additions to each buggy/fixed pair. That changes 8 review inputs. The other 12 stay the same. The model, product code, prompts, rules, code changes being reviewed and review grouping all stay the same. This lets us check the effect of giving the reviewer more relevant code before deciding whether to change the reviewer itself.

The additional identifier files were fetched from the exact upstream versions used in the first test. Their contents are identical before and after that fix. All added excerpts retain their real file paths and line numbers. The reviewer receives source code, without the expected answers or instructions to find a particular bug.

This is a follow-up on cases we have already inspected. It is not a new test of previously unseen bugs.

## What we checked without making new AI calls

- **28 checks passed:** the necessary connecting code is visible in the text that would be sent to the reviewer, in both buggy and fixed examples. If these lines are dropped, preparation fails.
- **All 20 saved review groups still work with the new inputs:** we replayed the old AI answers through the existing review software. Their confirmed and possible warnings stayed the same.
- **The review scope and rules are unchanged for all 20 cases.**

These checks show that the prepared inputs include the intended code and still accept the old answers. They do not show that the AI now confirms the two uncertain bugs or explains the two security risks. Only new reviews can tell us that.

## Why the new reviews did not run

The runner checks the subscription before starting a model request. At least one usage window had reached the preset 80% stop threshold, so it started **zero model requests**. It did not switch to an API key or another model.

The [original results](../fresh-pr-pairs-20261031/README.md) remain unchanged: 6 expected bugs confirmed, 2 possible, and 2 expected security consequences not clearly reported despite related valid warnings. There were no warnings on the 10 fixed examples in that original run.

## What remains

Once subscription usage is below the threshold, run the prepared 20 reviews. Then check every warning against the source and compare:

1. Can the reviewer now confirm the identifier and month-name bugs?
2. Does it explain the hidden-data and credential-handling risks?
3. Do the fixed examples still avoid incorrect warnings?

If the security explanations are still incomplete, make a focused reviewer change and test it separately. No improvement is claimed in this report, and no production reviewer code has changed.

## Running the prepared test

The [runner](../../paired-context-followup.cjs) uses the existing Codex subscription adapter. It checks usage before starting and again before each model request. It uses the same model and backend snapshot as the original run, with a maximum of 40 model sessions, including verification. It refuses to repeat an existing live attempt.

On the current workspace, with a Codex executable available on PATH:

```powershell
node benchmarks/paired-context-followup.cjs live --out .benchmark-runs/paired-context-followup-20261031-v1 --codex codex.exe
```

The command checks usage again. If usage is still too high, it stops before making a model call. A completed run still needs source-based judging before publishing a new score.

A fresh clone also needs the private baseline inputs, backend snapshot and additional source files. To prepare a fresh follow-up directory:

```powershell
node benchmarks/paired-context-followup.cjs prepare --baseline .benchmark-runs/fresh-pr-pairs-20261031-v1 --extra .benchmark-runs/paired-context-followup-20261031-v1/extra-source.private.json --out .benchmark-runs/paired-context-followup-new
```

The original baseline remains separate. Public evidence contains no raw model prompts, subscription percentages, credentials or complete upstream source files.

- [Prepared test settings and source fingerprints](protocol.json)
- [Checks of the code visible to the reviewer](visibility.json)
- [Old-answer compatibility check](compatibility.json)
- [Why execution stopped before the first review](execution-status.json)
