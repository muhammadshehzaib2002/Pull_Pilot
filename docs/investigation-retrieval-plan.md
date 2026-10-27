# Reach relevant source within investigation limits

## Observed problem

The Codex subscription pilot attempted 34 reviews over 17 frozen PRs. Eleven
investigation reviews were partial. Per-review reasons overlapped: output limits
(5), unavailable tools/files (6), source limits (4), partial searches (3) and a
turn limit (1). These are coverage results, not an accuracy measurement.

The implementation currently searches eligible files alphabetically and can use
all 32 downloads or 256 KiB before a later targeted read. Result pages stop at
30 paths/matches or 8 KiB without continuation coordinates. The conversation can
discard an otherwise useful tool result when its remaining 24,000-byte allowance
is smaller than that result. Frozen inventories also include files with no saved
body, so broad searches can waste retrieval attempts on known missing source.

## Changes

1. Prioritize assigned changed files, then nearby files, for broad searches.
   Keep deterministic ordering and existing exclusion/access/commit checks.
2. Reserve eight download slots and 64 KiB for targeted reads. Broad search may
   use the remaining portion of the existing totals. Do not increase the totals.
3. Add snapshot/query/inventory-bound continuation cursors to file discovery and
   literal searches. Return the next source line when a read page is truncated.
   Preserve whole source lines and exact coordinates. Explain oversized lines.
4. Pass the remaining conversation output allowance into tools so they return
   useful smaller pages instead of an entire result being discarded.
5. Disclose source bodies known to be missing in frozen snapshots. Avoid spending
   downloads on them; never fetch current network source to fill historical gaps.
6. Keep incomplete searches and omissions visible. Pagination does not erase
   earlier partial coverage or prove the repository was exhaustively inspected.

## Validation

Reproduce search starvation, late-file discovery, missing frozen source and
truncated results with offline tests. Verify continuation through multiple pages,
cursor scope rejection, byte limits, cached reads, ignored/sensitive paths,
revoked access and cancellation. Exercise the production loop and hosted/local
callers, then run backend, CLI and benchmark checks. Preserve the original live
pilot and its findings. A new live comparison is needed to measure any change in
completion or detection quality; offline checks only prove retrieval behavior.

## Verification results

- Six new regression checks failed against the old retrieval implementation;
  all pass after the change, together with paging, replay, byte/download-budget
  and exclusion tests.
- Backend build passed. Full backend suite: **2,771 passed, 84 skipped**. External
  integration suites remain skipped without their disposable services.
- Standalone CLI build passed; all **57 CLI checks** passed, including changed-file
  prioritization through local investigation.
- AACR and PR-scale suites: **81 passed**, including the subscription-only runner
  checks and frozen missing-body regression.
- The deterministic offline source-access probe improved from **6/14** readable
  targets to **14/14** across the eligible subset of the frozen 17-PR pilot.
  Three PRs lacked a saved changed-source target eligible for the probe. This is
  not another live review or evidence of improved bug-detection accuracy.
- [Reports and reproducible probe](../benchmarks/evaluations/investigation-retrieval-20261027/README.md)
  keep the original live pilot separate from the offline follow-up. No new live
  model requests, API billing or credit operations were used for this fix.
- All **181 general benchmark checks** passed. Existing frozen predictions,
  scoring reports and provider failures remain unchanged.

Deploy the rebuilt API and worker together to use the hosted change. The shared
local engine receives it when rebuilt and separately released. No database
migration or increase to download, byte, turn or tool-call ceilings is required.
