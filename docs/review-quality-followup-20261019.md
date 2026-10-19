# Review-quality follow-up — 2026-10-19

The owner authorized sequential fixes, tests and separate pushes. Request
budgeting, async/supported-input reasoning and remediation guidance are pushed.
The implementation was frozen at `e698bb8`; `5758749` adds the frozen evaluation
inputs without changing production code. Accuracy conclusions require the live
results below, rather than the passing unit suite alone.

## Implementation and checks

- `62838f2`: configurable byte budgets, complete mandatory diff/owner rules,
  bounded optional context and request-local source-reference coverage.
- `98b621b`: distinguish source indexes from successful-result counts, inspect
  rejection/stop behavior, and distinguish supported inputs from incidental
  old-code tolerance. Fixed validation codes retain no source or credentials.
- `ecd68b4`: compare proposed behavior with the supported trigger and boundary
  cases; keep supported findings with behavioral advice when code is uncertain.
- `e698bb8`: reuse unused related-file allowance for changed source while
  reserving callers/contracts. This final change passed 451 focused AI checks
  and the build. Before it, the full backend suite passed 2,076 checks with 79
  database checks skipped; 145 offline benchmark checks also passed.

The [request-budget documentation](review-request-budget.md) distinguishes
byte limits from tokenizer, completion and account allowances. Two earlier ky
diagnostics are separate development runs, not final candidate results: one
HTTP-200 response failed validation; the later implementation delivered a
finding. Neither replaces the original rejected attempts.

## Frozen evaluation method

The [plan](../benchmarks/evaluations/quality-followup-20261019-plan.json) fixes
the production fingerprint, model, 16,000-byte Grok profile, all input hashes,
one repetition and 103 planned reviews:

- The original 97 domain cases, with 50 frozen target bugs. The comparator uses
  the original cached baseline, preserving its dates and first-attempt failures.
  It is not a same-day randomized baseline or a causal model/prompt experiment.
- The previously inspected p-map #88 bug/control pair, used for development.
- Four fresh cases from p-map #40 and p-retry #82. These locally unused PRs were
  frozen before reading their model outputs. They are reversed implementation
  fixes and forward-fix controls, not original bug-introducing PRs. Full source
  and unchanged public API declarations are frozen with MIT attribution;
  downloaded upstream code and tests are not executed.

Calls are paced by observed numeric quota headers. Every planned case receives
at most one attempt in this frozen cohort, and failures are never replayed to
obtain a preferred answer. Provider errors, malformed evidence and empty
successful reviews are distinct outcomes. Latency excludes parent-process
pacing; unknown cost is not zero. Model-returned evidence coordinates do not
prove semantic correctness or a safe remedy.

Adjudication is a manual Codex source/contract audit using the frozen targets,
authored semantic tests and pinned upstream regression evidence. Independent
human adjudication remains pending. General production accuracy and stable
noise reduction cannot be inferred from this small convenience sample.

## Results

This cohort was stopped before more paid calls after diagnosing repeated
unnecessary-citation failures. Every original attempt is preserved:

| Phase | Planned / attempted | Successful / failed | Delivered targets | Unsupported comments |
| --- | --- | --- | --- | --- |
| Domain | 97 / 20 | 17 / 3 | 9 / 12 attempted opportunities | 1 |
| Known async pair | 2 / 2 | 1 / 1 | 0 / 1 | 0 |
| Fresh PR pairs | 4 / 4 | 3 / 1 | 1 / 2 | 0 |

The 77 unattempted domain cases are not evaluated. No full-domain comparison is
published for this partial cohort. Both fresh fixed controls returned no
findings, and the undefined-callback target was delivered. The known safe async
control also returned no findings, while the regression failed citation checks.
Failed reviews are not safe controls or demonstrated semantic model misses.

Private diagnostics for these public fixtures show some model responses
identified a valid changed cause, then supplied an extra reference with a wrong
side or line number. Validation correctly rejected the complete envelope. One
domain request instead received HTTP 400; no claim is made about its exact body.
There were no HTTP 413 failures in this cohort. Budgeting therefore enabled
requests, but did not by itself establish reliable completed reviews.

The cumulative-refund control still received an unsupported missing-state
warning. Its hypothetical NaN consequence is possible, but no supplied caller
or optional-field contract establishes that input. Supported-input reasoning
remains imperfect. These results do not establish stable noise reduction.

The next implementation requests exactly one changed-cause reference rather
than encouraging optional extra references. The validator remains strict and
legacy evidence stays readable; no malformed finding is silently salvaged. Its
451 focused AI checks, 151 offline benchmark checks and backend build passed. A new implementation and plan
will precede the renewed full-domain evaluation. The four fresh cases above
are now development cases; new PRs must be frozen for fresh confirmation.
