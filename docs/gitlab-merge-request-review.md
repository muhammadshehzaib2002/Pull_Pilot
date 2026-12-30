# Review GitLab merge requests with Pull Pilot

This template runs Pull Pilot on a customer's merge-request changes and saves a
downloadable review report. It is separate from this repository's pipeline that
tests Pull Pilot itself.

The first version produces **report.md** (readable text) and **report.json**
(structured results). It does not post comments or change customer code.

## Set it up

1. Copy [the template](../examples/gitlab/pullpilot-review.yml) into your project
   at `.gitlab/pullpilot-review.yml`.
2. Add it to your existing `.gitlab-ci.yml`. Keep your other includes and jobs:

   ```yaml
   include:
     - local: .gitlab/pullpilot-review.yml
   ```

3. In **Settings > CI/CD > Variables**, choose your provider:

   | Variable | Value |
   | --- | --- |
   | `PULLPILOT_PROVIDER` | `CLAUDE`, `OPENAI`, `GEMINI`, `GROK`, `GROQ` or `DEEPSEEK` |
   | `PULLPILOT_API_KEY` | A key for that provider; store it as a masked CI/CD variable |
   | `PULLPILOT_MODEL` | Optional model supported by your provider/account |

   For Ollama, set `PULLPILOT_PROVIDER=OLLAMA`, `PULLPILOT_OLLAMA_URL` to a server
   reachable from the runner, and `PULLPILOT_MODEL` to an installed model. A cloud
   API key is not required for Ollama. The website vault is not automatically
   available to CI, and delegated coding-agent subscriptions are not used here.

4. Ensure your workflow allows `merge_request_event` pipelines and your stages
   include `test`. If your project uses another stage name, change the job's
   `stage` to an existing one. Do not replace existing workflow rules blindly.
5. Open a merge request between branches in that same project. The review starts
   automatically when the MR pipeline runs and the required variables are available.

Only enable provider credentials for projects/contributors whose CI configuration
you trust. Masking hides a key in logs; it does not stop a modified CI script from
using it. Protected variables may be unavailable to ordinary feature-branch MRs;
keep your chosen protection policy and use eligible branches/runners. GitLab
documents [MR access to protected variables and fork behavior](https://docs.gitlab.com/ci/pipelines/merge_request_pipelines/).

Real reviews call your selected provider and may incur charges. This repository's
automated template tests use fake responses and make no paid model calls.

## Download the report

Open the merge request's pipeline, select **pullpilot-review**, and download or
browse its artifacts. Start with `report.md`. It lists findings, suggested fixes,
possible findings, failed groups and coverage. `report.json` contains the same
review data for other tools. Reports may quote private code, so the template
restricts downloads to project Developers and higher and expires artifacts after
7 days. GitLab's job-token access rules still apply; see [artifact access](https://docs.gitlab.com/ci/jobs/job_artifacts/).

Findings alone do not fail the job: CLI exit `0` means it completed, including
reviews that found bugs. A setup/provider/group failure returns a nonzero exit.
If a report was created, GitLab uploads it even on job failure. Early setup errors
can leave no report; read the job log. A review timeout may also prevent uploads.
Skipped files and possible findings remain visible; a green job is not a promise
that every file was reviewed or that the change is bug-free.

## What gets reviewed

- The exact MR diff base and source-head commit, with full Git history available.
- In merged-result and merge-train pipelines, the source branch is reviewed,
  rather than the synthetic merge with the target branch. Conflicts or bugs
  introduced only by that synthetic merge are outside this template's scope.
- The checked-out source commit supplies `.aipr.yml` rules and local source.
- The CLI's normal exclusions, grouping, scanners and finding verification apply.
  Convention discovery is disabled to avoid an extra classification call.
- Fork MRs are skipped, whether their pipeline runs in the fork or the parent.
  There are no GitLab API writes, MR comments, customer test runs or application builds.

The job uses Node.js 22 with Git, installs the published `pullpilot@1.3.0` package
without install hooks, and limits a review to 10 minutes within a 15-minute job.
CLI 1.3.0 also reads related
files during a review, which can add model calls; an Ollama model must support
tools. It does not install your project's dependencies. A compatible runner, npm network
access and access to your AI provider/Ollama server are needed. Missing commit
history fails clearly instead of reviewing the wrong range. Existing reports are
not overwritten. Edit this reviewed copy to upgrade the CLI intentionally.

The template reuses the existing CLI. It does not add GitLab login, a GitLab App,
dashboard repository connections or hosted GitLab review support. Posting an MR
summary or inline comments can be added as separate later features.

GitLab defines the commit and event variables in its
[predefined-variable reference](https://docs.gitlab.com/ci/variables/predefined_variables/).
