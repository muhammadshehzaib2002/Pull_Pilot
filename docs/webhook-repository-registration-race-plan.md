# Recover concurrent webhook repository registration

## Confirmed issue

Two webhook requests can both miss the initial repository lookup before either
inserts a row. The existing unique constraint on `(installationId, githubRepoId)`
allows one insert and rejects the other with Prisma `P2002`. The second request
currently returns HTTP 500 before its commit is queued.

## Implementation plan

1. Keep the existing lookup and creation path. Catch only `P2002` around the
   automatic repository insert; propagate other database errors normally.
2. After that conflict, read the existing row using the exact composite unique
   key: database installation ID plus stable GitHub repository ID. Include its
   installation and verify ownership before continuing with the existing quota,
   commit deduplication, and queue logic.
3. Do not change ownership or reactivate a disconnected repository during
   recovery. If the winning row cannot be read, report the genuine database
   failure rather than pretending the delivery was processed.
4. Add a deterministic simultaneous-request regression: hold both initial
   lookups until they have observed no row, allow one insert to win, reject the
   other with `P2002`, and assert both different commits reach the queue. Also
   cover same-commit deduplication, exact lookup scope, successful ordinary
   creation, inactive/foreign ownership, missing recovery rows, and unrelated
   database failures.
5. Run the focused tests, full backend regression suite, production TypeScript
   build, and diff checks. Review, commit, push to GitHub master, and verify the
   remote commit.

## Deployment

Deploy the updated API to activate this fix. The existing unique constraint is
sufficient; no schema migration or worker deployment is required for this change.
This does not automatically recover webhook deliveries that already failed.

## Verification results

- Eleven new controller regression cases passed, including deterministic
  simultaneous insertion for distinct commits and for the same commit. Both
  deliveries return successfully, with two queued reviews for distinct commits
  or one review/quota reservation for a repeated commit.
- Exact installation/repository lookup, quota ownership, ordinary first-time
  creation, inactive rows, changed ownership, unrelated insert failures, missing
  recovery rows, and recovery-read failures are covered.
- Full backend suite: **2,161 passed, 84 external integration tests skipped**.
- Production TypeScript build and `git diff --check` passed. The concurrency
  regression models the database conflict; no live production database race or
  deployment was exercised.
