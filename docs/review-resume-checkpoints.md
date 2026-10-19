# Resume reviews after paid AI work

## Confirmed gaps

Saved PR delivery plans already resumed safely. Their checkpoint was created
after model output processing, optional test-gap AI, database check writes, and
the GitHub posting-identity lookup. Failures in that interval could repeat paid
analysis. Push reviews had no equivalent saved result before final publication.

GitHub comment sends already had a delayed delivery path. Other GitHub calls
could discard retry headers while wrapping errors, leaving only the ordinary
one-second/two-second queue retry schedule.

## Changes

- Add encrypted PostgreSQL checkpoints per job and stage: `REVIEW`, `TEST_GAPS`,
  and `ARTIFACT`. No key, provider client, or credential is saved in a checkpoint.
- Insert a unique `STARTED` receipt before a paid stage. Save its output as
  `READY` immediately when it returns, before other database or GitHub calls.
  Retry a failed save up to three times using the same answer held in memory.
- Freeze the main answer with its rule/security checks, reviewed diff, config,
  provider/model metadata and context/feedback metadata. Retries reuse this
  snapshot instead of fetching a new diff/context or calling the main AI again.
- Checkpoint optional test-gap results separately, including empty/null reports.
- Save the completed artifact before check publication or GitHub posting identity
  lookup. Resume PR delivery preparation or push completion from that artifact
  without needing the AI vault. Existing durable GitHub delivery receipts remain
  authoritative once a PR delivery plan exists.
- Reauthorize repository ownership/access before loading saved work. Existing
  cancellation, terminal states and idempotent occurrence/check writes still apply.
- Normalize GitHub 403/429 rate limits and preserve `Retry-After` or
  `x-ratelimit-reset` through access checks, installation tokens and diff fetches.
  Wait at least a minute when GitHub supplies no usable time. Move the job to
  delayed with its BullMQ token; the wait does not spend a failed attempt or hold
  a worker slot. Bound these waits to 24 hours from the original queue timestamp.
- Keep ordinary transient failures exponential and retain existing bounded
  retries for explicit retryable AI-provider rejections.

## Limits and retention

There is no atomic transaction shared by the external AI provider and PostgreSQL.
If a process dies after sending a request or an answer cannot be persisted, a
`STARTED` receipt remains. Automatic replay fails closed as `ai-request-unconfirmed`
instead of risking another paid request. The user may need to inspect provider
usage and deliberately start a new review; this can sacrifice automatic completion
when the request outcome is unknown. This fix does not refund provider charges or
claim that every provider 5xx response is unbilled.

Checkpoint envelopes authenticate their job, stage and format version as well as
encrypting the payload. Disconnect clears extra payloads. The existing minute
maintenance pass clears a bounded batch of completed/failed/inactive or
24-hour-old checkpoint payloads, retaining small claim receipts so cleanup cannot
enable another paid dispatch. Deleting the job cascades its checkpoint rows.

Existing reviews that completed an AI request before this migration cannot gain a
retroactive receipt. Drain old workers before deploying the new retry protocol.

## Deployment and verification

1. Apply `20261026000000_review_checkpoints` with the existing migration deployment
   process, regenerate Prisma Client, and deploy the API and worker together.
2. Drain/stop old workers before starting the new version. Pushing code does not
   apply this migration or deploy a running process.
3. Failure-injection tests exercise PR/push database failures, phase-update errors,
   delivery-plan failures, completed-artifact save failures, optional paid-step
   reuse, and a failed post-response checkpoint save. They assert one main AI
   dispatch and no re-fetching of saved review input.
4. Service tests use real encryption with a mocked durable store to check
   concurrency, ambiguous outcomes, write-only retries, corrupt/cross-job payloads,
   null outputs, provider retry policy and bounded payload cleanup.
5. GitHub timing tests cover primary resets, secondary limits, retry seconds/date
   headers, malformed hints, wrapped access/diff/token errors, delay tokens,
   exhausted ordinary attempt counts and the maximum waiting window.

The optional PostgreSQL integration suite requires both `DATABASE_URL` and
`REVIEW_CHECKPOINT_TEST_DATABASE_URL` to identify the same migrated disposable
local database ending in `_test`. It exercises the unique claim, encrypted replay,
crash receipts and cascading deletion without live provider calls.

Validation: **2,150 backend tests passed; 84 external integration tests skipped**,
including the three new PostgreSQL cases because no disposable test database was
configured. The production TypeScript build, Prisma generation/schema validation,
and `git diff --check` passed. No live AI/provider billing test or production
database migration/deployment was performed.

## References

- [GitHub API rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
- [BullMQ process-step jobs and delayed attempts](https://docs.bullmq.io/patterns/process-step-jobs)
