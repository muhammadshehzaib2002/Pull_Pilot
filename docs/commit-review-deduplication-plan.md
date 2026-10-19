# Review each automatic commit once

## Problem

The existing unique index identifies jobs by repository, event type, reference,
and commit. A push and a pull-request update therefore create separate jobs for
the same repository/commit and can each reserve quota and call the AI.

## Plan

1. Share an atomic repository/commit claim between webhooks and the fallback
   poller. Lock the repository row inside a short PostgreSQL transaction before
   looking up and inserting the job. Existing rows participate in the lookup;
   historical jobs and billing receipts need no migration or deletion.
2. Resolve branch pushes to an open PR at the same head before claiming, keeping
   PR diffs and inline comments when the push notification arrives first. A
   failed GitHub lookup must fail the delivery before quota is reserved.
3. Claim before quota checks, notices, reservation, and queue insertion, so
   sequential and simultaneous duplicates have no billing or posting effects.
4. Test both delivery orders, concurrent deliveries, new commits, separate
   repositories, exhausted quota, push-only reviews, and PR comment metadata.
   Run backend regression tests and the production build, review, commit, push,
   and verify the remote commit.

## Scope

Identity is scoped to a connected repository record and commit SHA. Explicit
manual re-reviews retain their existing behavior. Historical duplicate charges
are not refunded by this fix. Deploy both the API and worker together so every
automatic producer uses the same claim protocol. No database migration is needed.

## Verification

- Full backend regression suite: 2,096 passed, 81 skipped. The skipped tests
  require external integration configuration, including the two new PostgreSQL
  claim tests. No local PostgreSQL test database or Docker engine was running.
- Controller tests cover push first, PR first, simultaneous delivery, an earlier
  standalone push, new commits, distinct repository records, exhausted quota,
  one quota notice, and GitHub lookup failure before a charge.
- Service tests check the repository lock, query scope, statement order,
  Read Committed isolation, missing SHA rejection, and lock failure handling.
- GitHub resolution tests cover nested branch names, exact SHA/repository
  matching, pagination, no match, and API failures. The poller also recognizes
  existing cross-event jobs after its Redis cache entry expires.
- Backend production TypeScript build passed.

The PostgreSQL concurrency test uses separate Prisma clients and eight competing
claims. To run it, apply the existing Prisma migrations to a disposable local
database ending in `_test`, set both `DATABASE_URL` and
`COMMIT_REVIEW_TEST_DATABASE_URL` to that database, and run the backend test file
`src/services/commit-review.integration.test.ts`.
