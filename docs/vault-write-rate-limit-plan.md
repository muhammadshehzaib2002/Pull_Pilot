# Limit per-user AI key saves

## Confirmed issue

`PUT /api/vault` authenticates the caller but admits every key-saving request.
Encryption shares four active derivation slots and a bounded 64-entry backlog
with other operations in the API process. One account can fill that capacity,
causing unrelated users' saves to fail with encryption errors.

## Plan

1. Wrap the authenticated PUT handler with a dedicated per-user guard before
   controller validation, encryption, and vault writes. Derive identity only
   from `req.auth.userId`; ignore submitted IDs, IPs and token rotation.
2. Admit at most five attempts per 60-second window and one unfinished save per
   user. Return HTTP 429 and `Retry-After` for excess requests. Rejections must
   neither extend the window nor enqueue encryption work.
3. Hold the per-user operation slot until the async controller settles, including
   encryption/database errors and client disconnects. Release in `finally`, not
   on the response's `close` event, because crypto may still be running.
4. Bound limiter state to 5,000 users per process. Prune expired inactive entries;
   never evict an active user's guard or reset a pending operation at a window
   boundary. If the table remains full, reject new entries with a retryable 503.
5. Keep GET/DELETE authentication and behavior, encryption settings, and stored
   ciphertext compatibility intact. This guard protects the process-local pool;
   each API process has its own counters, matching the existing limiter pattern.
6. Add focused policy tests and real HTTP route/controller tests for request
   bursts, different users, rotated sessions, ignored client identity fields,
   time-window recovery, errors, disconnects, and unaffected GET/DELETE routes.
   Run the backend suite, production build and diff checks, then review, commit,
   push to GitHub master and verify the remote commit.

## Deployment and scope

Deploy the updated API. No migration, new secret, Redis dependency, or worker
change is needed. Counters reset on API restart and apply per process, not as an
account-wide distributed quota. Five attempts includes validation and failed-save
attempts; overlapping rejections do not consume additional allowed attempts.
This addresses one account monopolizing key-saving encryption work; it does not
reserve encryption capacity against every other source of application load.

## Verification results

- Twenty new policy/HTTP cases passed. An 80-request same-user burst admits
  only one unfinished encryption operation; another authenticated user can save
  successfully while it is pending.
- Covered verified identity across token/IP changes, forged body IDs, expired
  windows, remaining retry times, invalid saves, errors, aborted clients, bounded
  state, and preserving active guards during cleanup. GET/DELETE remain usable
  after exhausting the write allowance.
- All 49 focused tests passed, including the existing vault controller and real
  encryption round-trip, compatibility, concurrency and backlog checks.
- Full backend suite: **2,181 passed, 84 external integration tests skipped**.
  Production TypeScript build and `git diff --check` passed.
- HTTP tests use the real authentication middleware, limiter, route, controller
  and error handler with mocked sessions, encryption and database operations.
  No real user key, live provider call or production deployment was used.
