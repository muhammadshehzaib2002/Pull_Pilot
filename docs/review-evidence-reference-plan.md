# Server-generated evidence references

## Problem and scope

The 2026-10-23 domain follow-up recorded six citation-validation failures in
97 attempted reviews. Models must currently reproduce a path, diff side, line
number and exact source text. A wrong coordinate rejects the review, including
when a removed guard is the cause and the dangerous operation is unchanged.

Replace that copying task with selection of a server-generated changed-line ID.
This change addresses reference transport and validation; it does not establish
that a finding is true or improve model accuracy by itself.

## Implementation plan

1. Build a deterministic reference catalog from each assigned raw diff. Include
   nonblank additions and deletions, preserving renamed old paths and old/new
   hunk coordinates. Bind IDs to the complete diff, location and source text.
   Reject unsafe paths and ambiguous repeated locations.
2. Label changed lines in the existing bounded prompt. Ask all provider paths
   and the investigation loop for exactly one `{"id":"e1_..."}` evidence
   reference. Keep existing added-line inline-comment anchors separate.
3. Resolve IDs on the server to the existing stored path/side/line/hash evidence
   shape. Reject unknown, stale, malformed and mixed ID/coordinate references;
   never repair them by guessing. Keep legacy v2 coordinate validation for saved
   responses and existing clients. No database migration is needed.
4. Update the delegated benchmark output schema for ID references. Preserve
   historical results and receipts; changed prompts/schemas require a new cohort.
5. Verify removed guards, additions, renames, multiple hunks, repeated source,
   ambiguous locations, foreign IDs, source-like forged labels, storage privacy,
   provider integration, investigation and prompt budgeting using offline tests.
   Run the backend build, backend tests, benchmark tests and CLI checks.

## Acceptance and rollout

- An ID-only citation for a deleted guard resolves without copied source text.
- IDs from another diff/group and IDs embedded in repository text grant no trust.
- Existing v2 saved responses retain their strict validation behavior.
- Stored evidence contains coordinates and hashes, never copied source or IDs.
- Added label bytes count toward existing prompt limits; mandatory diff/rules
  stay complete, with an explicit failure if they cannot fit.
- Build and deploy the API/worker together after verification. The local CLI
  receives the shared implementation when rebuilt and separately released.
- Before claiming fewer live review failures, evaluate a newly frozen cohort
  with removed guards and correct controls. Retain historical failures and report
  completion, false positives, detection, usage and latency separately.

## Validation results

Implemented and verified offline on 2026-10-27:

- Backend build passed: `npm.cmd run build --workspace=apps/backend`.
- Full backend suite: **2,760 passed, 84 skipped** across 137 passing files.
  External integration suites remain skipped without their disposable services.
- General benchmark suite: **181 passed** using
  `node --test --test-concurrency=2 benchmarks/*.test.cjs`.
- AACR/PR-scale and new evidence regressions: **79 passed** using
  `node --test --test-concurrency=2 benchmarks/evidence-references.test.cjs benchmarks/aacr/*.test.cjs benchmarks/pr-scale/*.test.cjs`.
  The seven evidence tests also appear in the general suite; these counts overlap.
- Standalone CLI engine built with the new shared reference module; all **56 CLI
  tests passed** (`npm.cmd run cli:build`, `npm.cmd run cli:test`).
- All seven provider adapters resolve ID-only removed-guard evidence and reject
  unknown IDs. Investigation and existing legacy-evidence checks passed.
- Offline transport checks cover every changed line in the six original
  citation-failure fixtures, including a correct control. They do not rerun the
  AI, reclassify those historical outcomes or establish semantic correctness.

No live provider requests, deployment or npm publication were performed. Added
labels consume prompt space and may reduce optional context or cause an explicit
oversize failure; existing byte-budget checks passed. Completion-rate and accuracy
improvements still require a separately frozen live evaluation after deployment.
