# Automatic checks on GitLab

Normal branch pushes and merge requests run four jobs:

- **Backend:** generate the database client, compile TypeScript and run the backend tests.
- **Website:** generate Next.js route types, check TypeScript and run the frontend tests.
- **CLI:** build and test the command-line tool, test its release packaging, and save an installable archive.
- **Offline benchmarks:** check the pipeline rules, build the backend, run benchmark tests and run the local scanners.

The jobs use Node.js 22 and the versions in `package-lock.json`. They do not need
AI keys, a Codex subscription or production credentials. The database integration
suites remain skipped unless their explicit test-database variables are supplied;
these jobs do not start PostgreSQL or Redis. Website checks cover types and tests,
not a full Next.js production build. Scanner results are not an AI accuracy score.

When a branch has an open merge request, GitLab runs the merge-request pipeline
instead of also running a duplicate branch pipeline. A push after merging into
the default branch gets its own checks. Scheduled, API-triggered and manually
started branch pipelines are not enabled by this change.

Only tags matching `cli-v1.2.3` run the existing release job. That job still builds
and tests the CLI before publishing its GitLab release. Ordinary branch pushes
and merge requests cannot run the publishing job. No deployment is configured.

The checks are defined in [`.gitlab-ci.yml`](../.gitlab-ci.yml). GitLab needs an
available compatible runner and sufficient CI compute allowance to execute them.
Check progress under **Build > Pipelines** in the project. Failed checks make the
pipeline fail. To require a successful pipeline before merging, enable GitLab's
**Pipelines must succeed** project setting; this file does not change that setting.

For AI reviews of customer merge requests, use the separate
[review-report template](gitlab-merge-request-review.md). Our own pipeline tests
that template with fake AI responses and never activates its paid review job.

The routing regression checks can also be run locally after installing dependencies:

```sh
node --test scripts/gitlab-ci.test.cjs
```

These local checks cover branch pushes, merge requests, duplicate suppression and
release-tag isolation. GitLab remains the authority for complete CI validation.
The routing follows [GitLab's workflow rules](https://docs.gitlab.com/ci/yaml/workflow/)
and [job rules](https://docs.gitlab.com/ci/jobs/job_rules/).
