# Review-quality evaluation — 2026-10-18

The recovered development-domain evaluation found **49 of 50 frozen target
bugs**, **seven unsupported warnings**, and **two valid additional defects**.
The weakest domain was products: five of its ten fixed controls received an
unsupported warning. These are source-audited convenience-sample results, not a
production accuracy estimate. Independent human review is pending; the project
owner has agreed to review a separate packet.

## What was recovered

The published 2026-10-17 summary stopped at 42 attempts. The original ignored
local session actually finished all **97 planned cases**, covering payments,
orders, products, database operations, and faulty tests. Recovery validated the
corpus/input hashes, implementation, configuration, provider, and lockfile
cohort before collecting results. No successful domain review was called again.

The cohort contains **50 buggy changes and 47 fixed controls**. Three payment
controls had already completed in a different earlier phase and were excluded
from the original 97-case plan. They remain in their original report; do not
describe this cohort as one fresh 100-case experiment or imply those earlier
controls had no warnings.

The first-attempt record contains **95 successful pipelines, one rejected AI
request, and one scanner-degraded pipeline**. A later successful request and an
offline scanner-only recovery are recorded separately. They never replace the
original failures. All 98 original live attempts are represented in source
receipts. The three earlier controls plus these 97 cases account for all 100
domain cases, with the original phase boundaries preserved.

Artifacts: [run](../benchmarks/results/review-quality-20261018/domain/run.json),
[decisions](../benchmarks/results/review-quality-20261018/domain/labels.json),
[report](../benchmarks/results/review-quality-20261018/domain/report.md), and
[separate recoveries](../benchmarks/results/review-quality-20261018/domain/recoveries.json).

## Domain findings

| Domain | Attempts | Target bugs identified | Unsupported warnings | Additional valid defects |
| --- | ---: | ---: | ---: | ---: |
| Payments | 17 | 10 / 10 | 1 | 0 |
| Orders | 20 | 10 / 10 | 1 | 0 |
| Products | 20 | 9 / 10 | 5 | 2 |
| Database | 20 | 10 / 10 | 0 | 0 |
| Faulty tests | 20 | 10 / 10 | 0 | 0 |
| **Total** | **97** | **49 / 50** | **7** | **2** |

The existing scorer reports 98% target recall and 87.9% defect-comment precision
(`(49 target findings + 2 additional findings) / 58 comments`). Seven of 47
fixed-control attempts received a false warning. Two of those 47 attempts did
not finish the full pipeline; missing results are not successful clean reviews.
The equivalent false-warning count among completed control pipelines is 7/45.
These denominators are disclosed rather than treated as real-world prevalence.
Model: Groq-hosted `openai/gpt-oss-120b`, through the Grok adapter; not xAI Grok.
Exact total cost remains unavailable.

Decisions were made by Codex through source/contract inspection and the authored
regression proofs. The evaluator knew the targets and service identity. This is
not independent human adjudication, double-blind review, or evidence of a
competitive advantage.

### Why one target was not counted

The literal-search target is that a query `a.b` incorrectly matches `axb` after
literal substring matching is replaced with a regular expression. The two
comments instead report regex syntax errors and catastrophic backtracking.
Those are valid additional problems, but neither explains that frozen target
failure. Similar keywords, the same source line, or a compatible remedy do not
earn target recall. Ground truth was not changed to match the output.

The syntax error and literal-match behaviors have separate executable checks.
The availability warning has a supported nested-quantifier scenario; the
fixture does not establish the model's CRITICAL severity or application-scale
impact. V8 documents the underlying
[catastrophic-backtracking mechanism](https://v8.dev/blog/non-backtracking-regexp).

## Noise and remediation audit

Six false warnings invent unsupported input states: missing refund totals,
missing captured line prices, missing variant arrays, missing selected variants,
null prices, and a missing cache handle. No supplied caller establishes those
conditions. A missing caller does not establish that such input is supported.

The seventh warning incorrectly says `includes()` throws for `undefined` or
`null` search values. Those values, and ordinary numeric/boolean primitives, are
coerced to strings. Symbol and RegExp arguments have different semantics; this
audit does not claim all possible values are safe.

Some remedies also need correction: using the current catalog price cannot
recover a missing historical receipt price, and silently skipping a missing
cache's `delete()` cannot guarantee public cache invalidation. The executable
[evidence checks](../benchmarks/noise-evidence.test.cjs) demonstrate these
limitations on the model's own hypothetical inputs without treating those
inputs as established application defects. No suggested patch was applied.

## New public PR holdout

Three merged public bug-fix PRs were selected after freezing the production
review policy:

- [p-limit #108](https://github.com/sindresorhus/p-limit/pull/108): detached map calls.
- [p-map #88](https://github.com/sindresorhus/p-map/pull/88): mapper indexes for promises settling out of order.
- [Ky #867](https://github.com/sindresorhus/ky/pull/867): preserving numeric retry limits during option merging.

Each contributes its forward source fix as a target control and a reverse fix
as a reconstructed regression. These are six selected source changes, not
original bug-introducing PRs or full-repository review runs. Public code may have
appeared in model training; "holdout" means unused by local prompt tuning.

Full source snapshots, MIT notices, upstream regression-test diffs, commit pins,
input hashes, and the policy freeze are saved under
[holdouts](../benchmarks/holdouts/). PR titles, target descriptions, regression
tests, provenance, and labels are withheld from model input. Upstream code and
test suites were not executed. The local checks validate source hashes,
unchanged declarations, target separation, and exact patch application.

The first full-context request returned HTTP 413 without a model review. That
failed [pilot](../benchmarks/results/review-quality-20261018/pilot/report.md)
is preserved separately. Before any successful model output, a second input
version used the production-default eight-line diff context and a bounded
unchanged Ky declaration excerpt. Source changes, targets, model, and production
prompts stayed unchanged. The new corpus was frozen before further requests.
The second v2 call returned HTTP 429; subsequent calls were spaced at least 65
seconds apart, with a separate recovery for that control. The normalized error
does not identify which quota dimension was reached. These phases must not be
silently merged or reported as a flawless first pass.

All six v2 cases were attempted. The first-attempt record contains five
successful reviews and one failed clean-control request. The separate paced
recovery completed that control with no findings. No successful request was
repeated to obtain a preferred answer.

| PR-derived pair | Reconstructed bug | Forward source fix |
| --- | --- | --- |
| p-limit #108 | Correct detached-receiver finding | No findings |
| p-map #88 | **Missed: no findings** | No findings |
| Ky #867 | Correct lost-retry-limit finding | First attempt HTTP 429; separate recovery had no findings |

Thus **two of three frozen targets were identified**, with no unsupported
comments in the completed reviews. The two defect comments were correct under
this source audit. These tiny denominators do not establish reliable precision
or production accuracy. The mapper-index miss was a completed model response,
not a rate-limit failure. Capturing `index++` after awaiting an input promise
assigns indexes by settlement order; capturing it before the await preserves
iterable position. A local handwritten language-semantics check reproduces the
mechanism without executing downloaded source.

Artifacts: [run](../benchmarks/results/review-quality-20261018/holdout/run.json),
[decisions](../benchmarks/results/review-quality-20261018/holdout/labels.json),
[report](../benchmarks/results/review-quality-20261018/holdout/report.md), and
[separate recovery](../benchmarks/results/review-quality-20261018/holdout/recoveries.json).
Production prompts were not tuned on these outputs. Across the rejected pilot
and v2 phase, eight requests were made: six successful calls, one 413, and one
429. Exact API cost remains unknown.

## Independent review handoff

The project owner chose to review the packet. The local packet directory is
`.benchmark-runs/independent-domain-review-20261018/`, containing readable
`review.md` and editable `review.json`. Do not open the adjacent `.private.json`
mapping or the published decisions before saving the independent pass.
The six new PR cases have a separate packet at
`.benchmark-runs/independent-holdout-review-20261018/`. Start with that smaller
packet if reviewing all 103 cases at once is impractical. Packet findings and
blank decisions are unchanged by this source audit.

For each blind ID:

1. Inspect before/after code, the contract, and related context.
2. Mark each proposed finding valid, unsupported, duplicate, optional, or
   uncertain. Give its concrete trigger, changed cause, and consequence.
3. Inspect the proposed remedy separately for contract preservation.
4. Record any missed defects, including cases with no proposed comments.
5. Save decisions before consulting the private mapping; compare disagreement
   cases afterward. Do not resolve uncertainty by keyword matching.

The packet omits tool identity, case IDs, bug/fix labels, target answers, prior
decisions, and operational status. Conversation context may still reveal the
service, so this is metadata blinding rather than a claim of double-blind study.
Independent human validation remains pending until the owner's decisions exist.

## Reproduction and validation

```powershell
# Recover the original local session without making provider calls.
node benchmarks/evaluation.cjs recover --source .benchmark-runs/groq-account2-20261017 --plan .benchmark-runs/groq-account2-20261017/session.json --out .benchmark-runs/a-new-recovery

# Recompute the published metrics from the frozen run and explicit decisions.
node benchmarks/run.cjs --mode score --run benchmarks/results/review-quality-20261018/domain/run.json --labels benchmarks/results/review-quality-20261018/domain/labels.json

# Generate a new independent packet; answers remain outside that directory.
node benchmarks/evaluation.cjs packet --run benchmarks/results/review-quality-20261018/domain/run.json --out .benchmark-runs/a-new-review-packet

npm run benchmark:test
```

Validation: backend TypeScript build passed; the complete benchmark suite passed
after the new recovery, packet-blinding, holdout-integrity, and evidence checks.
The published reports are also rescored offline in tests, including preservation
of the first-attempt failures and the missed frozen targets.

The normal test suite makes no provider calls and performs no public downloads.
The new holdout downloader is explicit and refuses to overwrite a frozen
version. Only individually reviewed snapshot files are allowed through
`.gitignore`; raw experiments, keys, and private mappings remain ignored.

The next improvement target is supported-input reasoning and safe remediation,
especially product workflows. A separate future policy experiment should use
the development cases and reserve another untouched PR set for confirmation.
This evaluation does not claim that noise has been eliminated.
