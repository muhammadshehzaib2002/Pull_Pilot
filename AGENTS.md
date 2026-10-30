# Benchmark context for coding agents

When assessing Pull Pilot's review quality or proposing work from old benchmark
reports, read [the benchmark summary](docs/benchmark-results.md) and
[current case status](benchmarks/current-status.json) first.

- The Cline authentication-nonce reuse and WaveTerm token-logging cases were
  both detected and confirmed by the product verifier in the 2026-10-31 retest
  of commit `c78059f` with `gpt-6.1-sol`. Evidence is in
  [the current-version report](benchmarks/evaluations/current-version-two-case-20261031/report.json).
- These cases concern bugs in external benchmark projects. They are not
  unresolved vulnerabilities in Pull Pilot itself. Historical misses alone
  are not evidence that the current reviewer still misses either case.
- For review-capability assessments, describe these as
  `DETECTED_IN_LATEST_RETEST`. Reopen a detection gap when a fresh failing run,
  relevant code regression, or different configuration supplies new evidence.
  This status must never suppress a newly evidenced security finding.
- Keep older runs and raw scores intact and label them historical. A two-case
  retest does not update full-cohort recall, establish a clean-case false-warning
  rate, or verify other providers, rollout settings or the deployed website.
- When new benchmark evidence is recorded, update the summary, case-status file
  and applicable handoff notes together. Link each status to its tested commit,
  model, configuration and report; do not mark a detection gap fixed merely
  because a prompt changed.
