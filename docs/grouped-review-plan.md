# Review related files in smaller groups

## Goal

Review each eligible changed file in a bounded group with related code and tests.
Show which files were reviewed, failed, skipped, or have not run. Continue using
the user's configured provider, including Gemini and Grok.

## Implementation plan

1. Build a deterministic planner from the filtered diff and already fetched
   source. Prefer direct local imports and matching source/test names, then
   nearby files, then use remaining capacity so small PRs do not need extra
   requests. Preserve complete file diffs and original line numbers. Retain
   the existing whole-review admission limit. Bound group size and total calls;
   disclose binary/metadata-only files and reject excess groups before dispatch.
2. Prioritize background context for each group without new GitHub downloads;
   apply the existing section-selection and provider prompt budgets. Keep
   other changed files clearly labeled as HEAD source, rather than unchanged
   background. Preserve provider prompt limits, owner rules, and citation checks.
3. Freeze the input plan in an encrypted checkpoint before the first model call.
   Checkpoint every group's answer separately. Reuse saved answers after an
   explicit retryable rejection. Preserve the existing rule that an ambiguous
   request must never be automatically sent again.
4. Persist a file coverage ledger before and after each group. Cancellation, a
   non-AI error, or a retryable rejection while a queue retry is left still
   stops the review and keeps the existing failed/retrying job behavior. A final
   AI failure (invalid answer, unconfirmed request, group time limit, or a
   retryable rejection on the last attempt) fails only that group; later groups
   still run and the review is published as **partial**, never as a clean
   review. If every group fails, the review fails as before. Include coverage in
   final PR summaries, the job API, and the history details screen. Keep old jobs readable.
5. Verify grouping, cross-file context, citations, limits, cancellation, retry
   reuse, failed coverage, and old checkpoints with offline tests. Run backend
   and frontend checks, review the diff, commit only this task's files, and push
   to the configured GitHub remote.

## Acceptance criteria

- Every filtered file has exactly one coverage record; ignored files have an
  explicit skip reason. A successful empty answer still counts as reviewed.
- Related files share a group when they fit. Files and mandatory diffs are never
  silently truncated to fit a group.
- A retry does not repeat a successful group's paid call or refetch its plan.
- Cancellation prevents dispatch of subsequent groups. Failed and unattempted
  files never count as reviewed. Coverage describes supplied review scope, not
  proof that the model found every bug.
- One slow or failed group cannot discard the answers of groups that finished.
  A group whose request timed out or had an unknown outcome is never re-sent.
- Security/rule checks and final comment deduplication still run across the
  complete admitted diff. No live AI calls or credentials are needed for tests.

## Rollout and limits

Reuse the existing string-keyed encrypted checkpoint table; no database migration
is needed. Drain old workers before deploying because they do not understand
group plans. Existing saved REVIEW/ARTIFACT/delivery checkpoints remain readable.
The existing 64 KiB / 100-file admission ceiling stays in place. Several groups
can cost more and take longer than one call; sequential execution and a maximum
group count bound that increase. A single large file remains a single group and
can still exceed a provider-specific prompt limit. Benchmarking against Alibaba
is a separate evaluation, not a claim made by this implementation.

Deployment settings (not controlled by a PR's `.aipr.yml`):

| Setting | Default | Maximum | Behavior |
| --- | --- | --- | --- |
| `REVIEW_GROUP_MAX_FILES` | 10 | 20 | Changed files per group |
| `REVIEW_GROUP_MAX_DIFF_BYTES` | 24576 | 65536 | Target UTF-8 diff bytes per group; complete large files remain alone |
| `REVIEW_MAX_GROUPS` | 16 | 32 | Maximum main-review calls; excess plans stop before any group is dispatched |
| `REVIEW_GROUP_TIMEOUT_MS` | 180000 | 600000 | Time limit for one group's AI call (minimum 30000); a group over it is marked `ai-group-timeout` |

Invalid or nonpositive settings use the defaults. Groups also stop starting when
less than 30 seconds remain before the review deadline (`REVIEW_TIMEOUT_MS` minus
up to 90 seconds kept for delivery); those files are `SKIPPED` with reason
`REVIEW_TIME_BUDGET`, and saved answers are still reused. Group membership uses relative
local import hints, source/test names and directory proximity; it is not complete
symbol resolution. Alias-only and non-JS/TS relationships may rely on filenames
or directory proximity. A deleted file whose exact blob is added at another path
(a move that Git did not report as a rename) is grouped with its re-addition when
the match is unique. Other groups' fetched HEAD excerpts remain separate from
unchanged background files. Existing provider prompt limits are still enforced;
grouping does not guarantee that every account's token limit can accept a group.

When a PR has several groups, each request also lists the PR's files outside that
group with their change type (added, deleted, modified, renamed, moved, or binary),
so a group does not report a split change as missing. Only paths are listed, as
quoted untrusted data; they are not source and cannot be cited. The list is placed
before background context and omitted whole when the provider budget has no room.
Ignored files are not listed. Benchmark runners pass the same list, so cohorts run
after this change are not continuations of earlier ones.

Each group can return up to ten prioritized model findings. Optional test-gap
analysis remains a separate stage. The complete admitted original diff is used
for AI grouping, even when security scanners need placeholders for very long
lines. Scanner limits are still disclosed separately.

The file ledger is persisted during processing and returned by the existing job
detail API as `metadata.reviewCoverage`. History displays counts, file statuses,
skip reasons and incomplete coverage for stopped jobs. Successful summaries also
show the totals. Failed main reviews retain progress but do not publish partial
findings as a completed review. Old jobs without a ledger do not gain invented
coverage. A saved group can be reused without a vault key; unfinished groups
require the saved provider and model to still be configured.

## Verification results

Implementation is complete. Offline verification results follow. No live AI
requests, provider charges, database migration,
or running-service deployment are part of this change.

- Full backend suite: **2,562 passed, 84 skipped**. Skipped external integration
  suites were not supplied with their disposable service/database configurations.
- Full frontend suite: **286 passed** using `--maxWorkers=2`. An initial parallel
  run timed out in an existing dashboard test; that test and the full suite
  passed with bounded concurrency.
- Backend TypeScript and frontend production builds passed. Focused coverage
  tests include Gemini/Grok selection, grouping, source/test pairing, complete
  long lines, failed/pending file states, cancellation, encrypted answer reuse,
  missing-key reuse, call caps and job-detail metadata.
- `git diff --check` and focused ESLint checks for the coverage card and its tests
  passed. The final abort-listener cleanup also passed all 100 worker tests and
  the backend build.
