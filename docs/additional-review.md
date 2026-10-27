# Preserve repeated defects and look for omitted findings

Two mechanisms affect whether a review delivers every supported occurrence.

## Findings lost after generation

The old duplicate filter used similarly worded issue text across an entire file,
even when two unanchored findings cited different locations. It also treated
case-distinct Git paths as one file. Three new regression checks reproduced lost
findings before the change: sibling functions, separate removed guards with the
same summary location, and case-distinct file paths.

The filter now needs the same occurrence before merging prose: a matching inline
anchor, a shared changed-source citation, or the same positive source location.
Unchanged background context and adjacent line numbers alone do not establish
one defect. Explicitly named independent parameters are preserved on a shared
line. Reports of one supported cause can still merge and retain the stronger
severity. This conservative policy can retain more duplicate noise when source
identity is missing; it avoids guessing that two separate defects are one.

## Optional additional search

`REVIEW_ADDITIONAL_REVIEW_ENABLED=true` enables one further source-based search
after the draft, including after an empty draft. The default is **false** pending
evaluation; it adds real model usage and latency. Owner rules and repository
content cannot enable it. New hosted review plans freeze the operator setting,
and old plans retain their original behavior.

The additional request receives the exact assigned diff, selected context and
earlier candidates as untrusted data. Actual numbered investigation reads, when
available, also remain available. It explicitly checks parallel functions,
sibling parameters, alternate branches and independent failures in other hunks.
It does not extend the assigned source scope or assume a safe sibling is broken.
No tools or repository code execution are added by this request.

The shared schema/evidence validator checks its output. Earlier and additional
candidates are combined using occurrence-aware deduplication, then all candidates
pass through the existing verifier when verification is enabled. There is no
fallback to posting an unverified draft if the additional request fails. A valid
empty additional answer is allowed; no finding count is forced.

The total group ceiling remains ten candidates. The extra request can use only
the remaining slots. A full draft skips the extra request and discloses the
limit, rather than raising the ceiling or silently discarding candidates. The
complete request must fit the existing provider byte budget; no source is
silently removed. This can fail on a tight provider budget even if the draft fit.

Hosted `DRAFT`, `ADDITIONAL` and `VERIFY` steps have separate encrypted receipts
within the group checkpoint. Completed work is reused on retry; ambiguous work
is not automatically repeated. Access, cancellation, per-group timeout and review
deadline checks still apply. One group can fail while later groups continue and
completed groups are published with partial coverage. Coverage, GitHub summary,
dashboard and CLI distinguish extra candidates before verification from confirmed
findings. A completed extra search is not an exhaustive code audit.

## Development comparison

The Codex subscription adapter has an explicit `reviewPipeline` mode that uses
the same shared draft/additional/verification implementation. Its default legacy
mode stays unchanged for archived benchmark cohorts. The new mode chooses the
review or verifier structured-output schema explicitly, counts every session,
checks live plan allowance and has no API-key fallback.

`benchmarks/additional-review-pilot.cjs` freezes ten authored inputs before live
dispatch: the existing six multi-defect cases plus four new tenant/boundary cases.
There are five two-defect introductions and five correct controls. New authored
runtime checks reproduce both independent owner-boundary regressions and both
exact-stock regressions, with valid before/after controls. Only repository-authored
code runs in those checks.

Baseline and candidate use the same current dedupe and verifier. Only the candidate
enables the additional search. Trial order is deterministic and alternates which
variant runs first across cases. All calls use fresh Codex sessions with medium
reasoning, native tools disabled, ChatGPT sign-in and stripped API credentials.
The cap is 44 sessions, with a stop at 80% used in either allowance window.
These are stopping limits, not an allowance reservation or permission to purchase
credits. Outputs and account allowance snapshots remain in the ignored run folder.

This is a small, one-pass authored development comparison. The six original cases
were previously inspected; the four newly authored examples are also development
material, not an independent holdout. Source/contract adjudication must check the
specific failure mechanism, not keywords. Model judgments are provisional, and
correct-control noise, failed/unattempted reviews, usage and latency must remain
visible. More candidates alone do not demonstrate improved recall.

No deployment or CLI publication is performed by changing this checkout.

The [completed Codex comparison](../benchmarks/evaluations/additional-review-20261028/README.md)
delivered 10/10 labelled targets and no false comments on five controls in both
variants, with one overlapping target comment each. The extra search added no
candidates and increased median time from 9.8 s to 19.0 s. It remains opt-in.
Final-code offline replay reproduced all 20 saved outcomes without model calls.

## Verification

- Backend build passed; 2,850 backend tests passed, with 84 external-service
  checks skipped. Seven occurrence-retention regressions now protect sibling
  copies, removed guards, adjacent statements, named parameters, dotted fields,
  conflicting evidence/anchors and case-distinct Git paths.
- Frontend: 301 tests and the TypeScript check passed. Limited searches are
  disclosed rather than displayed as exhaustive coverage.
- Standalone CLI build, all 59 CLI tests and the external-install package smoke
  check passed.
- General/AACR/PR-scale benchmark suite: 274 checks passed. Two additional
  curated-report checks passed, reproducing the scored counts and checking that
  private account/allowance snapshots are absent.
- All seven provider adapters passed the combined draft/additional/verification
  transport checks. Those mocks test pipeline behavior, not semantic accuracy.
