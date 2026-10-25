# Pull Pilot: 1,000-PR evaluation plan

Status: implementation and collection in progress; no live AI run authorized.

## Dataset protocol

Target 1,000 unique historical PRs across 12 languages: 100 each for Python,
JavaScript, TypeScript, Java, Go, C#, C++ and PHP; 50 each for Kotlin, Rust, Ruby
and Swift. A separate 50-PR development pilot uses different repositories.
Final-test selection is frozen before model execution. Never tune on final-test
findings and then describe a rerun as an untouched holdout.

Candidates are not verified defects. Each PR keeps its original direction:
merge-base to submitted head. A bug-fix PR is not automatically a buggy example.
Do not reverse fixes or count authored/reconstructed cases as historical PRs.
Merged PRs are not automatically clean. Preserve unknown labels explicitly.

Sampling: deterministic ordering from a recorded seed, multiple repositories per
language, at most 20% of each final language quota from one repository. Language
attribution is verified from changed source paths; repository primary-language
metadata is only a candidate hint. Record diff-size bands, mixed-language cases,
unsupported/oversized/binary cases and every exclusion. Do not silently substitute
easier PRs after seeing a reviewer result. Report the resulting sample bias.

## Chunks and acceptance checks

1. Plan, language quotas, disjoint repository pools and collection manifest.
2. Bounded public candidate discovery and resumable pinned snapshots. Keep PR
   provenance, merge-base/head identities, diff hashes, tree/source availability,
   licenses and omissions. Collect real pilot inputs, not synthetic examples.
3. Offline snapshot adapter exercising the production discovery and read-only
   investigation tools. Tests prove exact-head reads, exclusions, missing-source
   disclosure and no access to labels, review comments or later fixes.
4. Paired baseline/investigation runner with isolated per-case sessions, complete
   diff/rule parity, frozen implementation/settings, dispatch reservations,
   token receipts, cancellation, checkpointed outcomes and no automatic paid
   replay after interruption. Plan/mock modes never claim AI quality.
5. Blinded judging packets, validated human labels and paired/per-language
   reports. Unknown truth/usage/cost stay unknown. Include failed, skipped and
   unattempted cases. Preserve false positives, duplicate warnings and valid new
   defects. Confidence intervals must resample PRs, not individual comments.
6. Integration tests, documentation, pilot collection receipts and delivery.

Every chunk is tested, committed separately and pushed to GitHub origin/master.
If GitHub rejects delivery, preserve local commits and record the actual error.
Do not rewrite remote history or use another account to bypass suspension.

## Fair comparisons

- Baseline: frozen prepared context, no dynamic retrieval.
- Investigation: same PR/model/rules, plus discovery and bounded search/read.
- Record source availability and retrieval coverage independently of findings.
- Grouping can change with discovery; disclose groups and requests, as these are
  part of the feature's effect. Add a same-context/no-tools ablation later if
  attribution between discovery and tool use is required.
- Competitors receive the same original PR identities and allowed source
  snapshot. Record any differences in prompts, tools, budgets and scope.
- Exact bug recall needs verified ground truth; comment approval labels alone
  do not establish how many bugs a reviewer missed.

## Resources and release gates

Public collection needs network access and is subject to GitHub rate limits.
Honor server rate limits, stop with resumable pending work, and never borrow
application/customer tokens. Keep large raw artifacts in an ignored local
content store; commit public provenance/hash manifests and collection reports.
Retain third-party license notices with source snapshots.

Only mocked provider testing is authorized. Any live pilot requires a later
explicit choice of provider/model and spending limits. Do not create API keys,
use vault credentials or make paid model calls in this implementation phase.

The 50-PR pilot validates collection, execution, labeling and actual cost before
scaling. Human adjudication and live model execution remain separate gates; an
implemented runner or downloaded PR is not a completed accuracy evaluation.

## Progress

- Plan and quota configuration: recorded.
- Collector, adapters, runner, reports and real pilot collection: pending.
