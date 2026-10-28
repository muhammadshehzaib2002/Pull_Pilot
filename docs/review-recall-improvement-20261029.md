# Recover lost review findings and check overlooked control paths

The earlier eight-PR comparison did not show a recall improvement. This change
addresses one reproduced delivery failure and adds generic review guidance for
the other missed behaviors. Historical predictions and judgments are unchanged.

## Reproduced cause and implementation

The Cline verifier cited `src/extension.ts:325` with side `after`. That exact
line **was supplied**, in a numbered `head` excerpt. The old resolver treated
the two labels as unrelated, rejected the reference as not supplied, and failed
the entire group even though the draft and verifier had returned findings.
This corrects the earlier high-level diagnosis of omitted evidence: the
evidence was present, but its post-change side label differed.

The source index now recognizes `head` and `after` as two labels for the same
post-change file coordinates. It still requires the exact path, source line,
line number and rendered source budget. Before/context namespaces remain
separate. Contradictory excerpts are rejected, including for server-issued
changed-line IDs. A merely unchanged head line does not become a changed anchor.
Previously valid side provenance is preserved so existing candidate identities
do not change just because both supplied forms are present.

The shared review policy also asks the reviewer to trace:

- Previously accepted inputs through new guards, normalization and defaulting.
- Missing versus empty values and observable error responses.
- Every exit after acquiring a pooled buffer, lock, transaction or other owned
  resource, including exceptions, cancellation, finally and ownership transfer.

The guidance does not name benchmark repositories, paths or reference answers.
Existing async/remedy guidance was shortened while preserving its obligations,
so the 16,500-byte context-contract regression still retains its required source.
No additional model pass is enabled by default.

## Deterministic saved-answer recovery

[`citation-recovery.json`](../benchmarks/evaluations/recall-improvement-20261029/citation-recovery.json)
uses the previous candidate's exact saved draft/verifier responses and original
context limits. With zero model calls, completed reviews change from **7/8 to
8/8**. All seven previously completed outputs are unchanged, and both findings
from the failed Cline review are delivered. This proves the source-label fix
recovers those saved findings; it does not prove their semantics or a general
increase in the model's detection rate.

```powershell
node benchmarks/aacr/verification-recovery.cjs --previous .benchmark-runs/recall-real-pr-20261029-v1 --out benchmarks/evaluations/recall-improvement-20261029/citation-recovery.json
```

## Frozen live follow-up

- Baseline backend: `784c0a6d1c5be678c73ade3f31e73c93d907365c` (same reviewer
  implementation as the earlier `1eaaac5` candidate).
- Changed backend: `65e708ef58b19d616235d17067712f611ef38c9b`.
- Four original-direction, pinned PRs: mpv, Cline, Ollama and ASP.NET Core.
  The last three exercise known misses/failures; mpv is a contrast whose prior
  bounded audit found no supported reference defects, not a guaranteed clean PR.
- Same source, grouped input, rules, model, reasoning and verification in both
  variants. All review requests are new, intentional observations in a separate
  cohort; no failed or uncertain historical paid request is retried.
- Model: `gpt-6.1-sol`, medium reasoning, existing ChatGPT/Codex subscription.
  Native tools, API fallback and additional defect-search pass remain disabled.
- **20 sessions total**, including judging, and the same stop before either
  allowance window reaches 80% used. No credit purchases or account changes.
- Provisional same-model source-cited judgment of every candidate and reference,
  after review predictions are frozen. Confirmed and possible findings remain
  separate. Failure, silence, latency and token usage stay visible.
- Plan SHA-256:
  `e810b7600de59168400dbe52b0710d0427734379714ec7b796cba806b3552c96`.

Private state: `.benchmark-runs/recall-improvement-20261029-v1/`. The follow-up
wrapper reuses the original audited transport and adjudication, while freezing
its smaller selection and lower cap before dispatch:

```powershell
node benchmarks/aacr/recall-followup.cjs --mode plan --out .benchmark-runs/<fresh-run-with-pinned-backend-snapshots>
node benchmarks/aacr/recall-followup.cjs --mode live --out .benchmark-runs/<fresh-run-with-pinned-backend-snapshots> --codex <absolute-codex.exe>
```

The live command refuses an already-started run. Regenerate reports without
inference using `--mode report`. Replay saved answers with
`benchmarks/aacr/recall-replay.cjs` in its default `run.private.json` mode.

These are previously inspected development cases, not an independent holdout.
One observation per version/PR cannot separate sampling variability from prompt
effects. The live comparison tests the combined policy and citation changes;
the unchanged-answer replay isolates the deterministic citation correction.
No production deployment or CLI publication accompanies these code changes.

## Live observations and validation

All eight planned review attempts completed (four per version). The run then
stopped at its frozen **80% allowance buffer**, before the first judge request
was dispatched. No model calls were made after that stop. The report is
`PARTIAL`, not a successful accuracy evaluation.

| Observed metric | Baseline | Improved reviewer |
| --- | ---: | ---: |
| Completed reviews | 4/4 | 4/4 |
| Failed reviews | 0 | 0 |
| Provider-confirmed candidates, not yet adjudicated | 3 | 5 |
| Silent reviews | 2 | 1 |
| Median completed review time | 35.2 s | 76.2 s |
| Model sessions | 6 | 7 |
| Reported input/output tokens | 278,664 / 3,680 | 226,759 / 5,113 |

Both versions reported two Cline candidates and the Ollama missing/empty-map
error-response change. Only the improved reviewer reported the relative-path
normalization concern and the ASP.NET exceptional-path buffer-return concern.
Neither reported anything on mpv. These are promising detection observations,
**not confirmed recall or precision gains**: live adjudication did not run, and
the baseline also completed Cline in this fresh observation. Only the separate
unchanged-answer replay isolates the source-label correction.

The source-backed second provider check ran normally. Its CONFIRMED label is
not independent benchmark adjudication. The report therefore uses `null` for
unknown quality measurements rather than reporting zero wrong warnings or zero
missed defects. No independent human validation has been performed.

Total: **13 metered Codex sessions**, **505,423 input / 8,793 output tokens**,
including **107,776 reported cached input tokens**, no unconfirmed sessions,
and no judge sessions. API dollar cost is unknown; API-key fallback is disabled.
Eight saved review outcomes reproduced offline with zero model calls. The
stopped run is retained and cannot be automatically replayed. A future judging
continuation must preserve the parent and all paid receipts; no such continuation
was attempted after the allowance-buffer stop.

The live wrapper was saved privately at its frozen hash before report-only
changes added explicit unavailable-quality handling. The publisher's separate
hash is in report.json. These formatting changes did not alter any prompt,
response, session receipt or source snapshot.

Validation: backend build and **2,938 backend tests** passed; **84 external-service
tests were skipped**. The CLI build and **74 CLI tests** passed. The external
package smoke check first timed out while npm fetched dependencies; a retry
preferring the existing npm cache passed, with no dependency or timeout changes.
The benchmark/transport suite and new recovery/report checks also passed.

See the [live report](../benchmarks/evaluations/recall-improvement-20261029/README.md),
[unknown-quality summary](../benchmarks/evaluations/recall-improvement-20261029/SUMMARY.md),
and [causal recovery](../benchmarks/evaluations/recall-improvement-20261029/citation-recovery.json).
