# Review quality comparison — 2026-10-19

Candidate production code is frozen at `dcd4a76`. The sequential implementation
and push record is in [the plan](review-quality-improvement-plan.md). Changed-file
source, source-reference validation, and execution-order/remediation instructions
are implemented. Accuracy and noise remain empirical questions.
The development panel improved, but the safe async control regressed and every
fresh candidate request exceeded provider limits. This work does not establish
that review quality is solved or that the candidate is ready for promotion.

## Development result

| Metric | Cached baseline | Candidate |
| --- | --- | --- |
| Planned / attempted | 16 / 16 | 16 / 16 |
| Successful / failed reviews | 16 / 0 | 14 / 2 |
| Target bugs detected | 6 / 8 | 8 / 8 |
| Additional valid defect comments | 2 | 1 |
| Unsupported defect comments | 7 | 2 |
| Adjudicated comment precision | 53.3% | 81.8% |
| Successful review-core median / p95 | 2,490 / 4,092 ms | 2,578 / 4,735 ms |
| Reported input / output tokens, including failed calls with usage | 36,857 / 11,529 | 47,714 / 13,691 |
| Cases without usage / with unknown cost | 0 / 9 | 1 / 16 |

On the **14 cases that succeeded on both sides**, unsupported comments changed
from **5 to 2**; precision changed from 61.5% to 81.8%. The two failed controls
are excluded from this comparison, so their missing comments receive no noise
reduction credit. Four previously noisy controls now return no findings; the
missing-variants warning remains and a new incorrect async-control warning
appears. These single-pass observations are encouraging but do not establish
stable noise reduction.

Both prior target misses are detected: literal substring semantics and p-map
promise-settlement index order. However, the candidate flags the safe p-map
pair and recommends moving the increment after `await`, which reintroduces the
real bug. The acceptance target of catching the async bug **without flagging its
safe pair is unmet**. Prompt guidance alone has not solved async discrimination.

The [complete comparison](../benchmarks/results/quality-comparison-20261019/development-comparison.json)
and [candidate report](../benchmarks/results/quality-comparison-20261019/candidate-development/report.md)
retain every attempt and explicit source-audit rationale.

## Fresh confirmation result

All four planned first attempts were retained on each side. The baseline
completed four reviews; **all four candidate requests failed with HTTP 413**.
No candidate findings, usage records or successful latency measurements were
returned. There are zero matched successful cases, so model accuracy and noise
cannot be compared. The candidate's failure-inclusive operational recall is
0/2; its model recall and precision cannot be measured from these failures.
Its zero comments are not evidence of safe controls.

The final ky request supplied a numeric limit of **8,000 tokens** and a requested
size of **9,624 tokens**, despite waiting for the quota to replenish. This is
request-size pressure, not something pacing alone resolves. Other HTTP 413
attempts did not retain token counts, so their exact limits must not be inferred
from the last case. Offline rendering shows the candidate ky bug request grows
from 13,101 to 26,046 UTF-8 bytes; the p-map bug request grows from 10,057 to
18,081 bytes. Byte counts are not token counts. The source/evidence additions
need a provider-aware prompt budget or sufficient provider capacity before
this confirmation can be completed successfully. No frozen input or model
prompt was changed to obtain a preferred confirmation result.

The baseline source audit credits ky's lost signal-reset defect and labels two
ky fixed-control warnings unsupported. Its p-map warning notices the extra
listener registration, but describes multiple rejection/unwanted-work effects
that the settled promise and `isResolved` guard prevent. It never identifies the
frozen retained-listener consequence. Under the strict trigger/cause/consequence
policy, baseline target detection is 1/2 with three unsupported comments. A
looser cause-only interpretation could credit that p-map target, producing 2/2
and two unsupported comments instead; that disputed decision is explicit in
the labels for human review. Neither interpretation validates the candidate.

See the [confirmation comparison](../benchmarks/results/quality-comparison-20261019/confirmation-comparison.json)
and [failed candidate report](../benchmarks/results/quality-comparison-20261019/candidate-confirmation/report.md).

## Study scope

- Development: 16 previously inspected cases, eight target regressions and
  eight corresponding controls. They deliberately select the seven known noisy
  domain controls and the missed p-map async pair. This is not a rerun of all
  97 domain cases. One candidate attempt per case; the baseline reuses its
  original saved predictions and explicit source-audit labels, preserving their
  original dates, usage and source receipts. No same-day randomized baseline or
  replicated causal estimate is claimed.
- Confirmation: two new public PR pairs, p-map #91 and ky #880, selected and
  frozen before reading confirmation outputs. The selection amendment replacing
  p-limit #109, which also changes its API contract, is retained. These are
  selected reverse-fix regressions and forward-fix controls, not the original
  bug-introducing PRs. Public source may have appeared in model training.
- Serialized input hashes match within each comparison. Confirmation includes
  changed-source excerpts that the old formatter ignores and the candidate
  renders. This measures the combined pipeline change. The benchmark supplies
  context directly; repository discovery and GitHub delivery are outside scope.
- All reviews use the established Groq `openai/gpt-oss-120b` configuration.
  First-attempt failures remain failures; they are never credited as quiet
  controls. No request was replayed to replace an unfavorable result.
- Adjudication is a Codex source/contract audit, not blinded independent human
  validation. The owner's independent review remains pending.

## Findings to retain when interpreting results

Validated source references certify supplied coordinates and line content.
They do not prove that the claimed trigger is supported. The candidate still
warned about missing product variants without a supplied malformed-input path.

The candidate's literal-search crash warning is valid, but its alternative
`catch { return []; }` remedy loses legitimate matches containing `(`. The
literal `includes` remedy preserves the contract. Detection metrics therefore
must not be read as endorsement of every suggested fix. The handwritten
`noise-evidence.test.cjs` checks this failure without executing model-provided
or downloaded source.

The p-map bug finding correctly identifies settlement-order indexes, but its
additional mention of duplicate indexes is unsupported: serial `index++` does
not create duplicates by itself. On the safe pair, rejected input values still
occupy their original iterable positions; counting only fulfilled values would
violate the stated mapper-index contract. The source also propagates rejection
and stops spawning new work. Source-reference validation accepted this warning's
coordinates, demonstrating that it cannot certify the model's semantics.

An `ai-invalid-response` attempt has no saved raw reply, so its exact rejected
field cannot be diagnosed from these artifacts. The upstream HTTP 413 attempts
have no usage records. Neither failure class is a clean review or a demonstrated
model miss. Numeric quota observations enabled paced continuation on previously
unattempted cases; the final confirmation failure then established a concrete
request size exceeding its token allowance.

## Reproduction and remaining work

Frozen inputs and selection records are under
`benchmarks/corpora/quality-development-20261019.json`,
`benchmarks/evaluations/quality-development-20261019-freeze.json`, and
`benchmarks/holdouts/quality-confirmation-20261019/`. Original corpora and
historical reports remain unchanged. Public snapshots retain MIT attribution;
upstream code and regression tests were inspected as data, not executed.

Each published report can be recomputed offline with `benchmarks/run.cjs --mode
score`. `benchmarks/quality-comparison.cjs` recomputes both complete-attempt and
matched-success metrics, including usage and failures. Historical partial cost
estimates are retained; no new pricing schedule was supplied and total costs
remain unknown. Median/p95 latency covers successful review-core
calls and excludes pacing, source discovery, queueing and GitHub delivery.

The next priorities are provider-aware prompt budgeting, correcting the unsafe
async-control advice and remaining unsupported-input warning, and diagnosing
the malformed response without automatic paid replay. Then repeat the broader
domain evaluation and use new PRs selected before tuning. These confirmation
cases are now development material. Independent human checks remain pending.

Validation: all 143 offline benchmark checks passed, including frozen-input
hashes, exact source-diff application, audit/report reproduction, failure-aware
comparisons and original-baseline preservation. No backend source changed
during this evaluation; the prior full backend suite passed 2,058 tests with
79 database checks skipped, and the backend build passed.
