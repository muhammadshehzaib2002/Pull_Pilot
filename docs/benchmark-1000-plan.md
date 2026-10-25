# Pull Pilot: 1,000-PR evaluation plan

Status: runner and initial portable pilot implemented; collection remains partial.
No live AI run authorized or executed.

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
- Collector, frozen source adapter, paired runner, judging packets and reports:
  implemented with offline/mock verification.
- Real data: 150 pilot candidates; 17 frozen PRs across 10 languages. The pilot
  target is 50; the final-test target of 1,000 is not collected or evaluated.
- Final-test candidate discovery has started: 88 metadata-only Python candidates,
  zero frozen inputs. This is an incomplete, unbalanced candidate pool, not the
  final dataset. No model or label evaluation has been performed on these PRs.
- Collection paused on the public API limit. The final receipt reports zero
  unauthenticated API requests remaining and the server reset timestamp; no
  credential or rate-limit workaround was used.
- The source bundle is 876,821 bytes and includes all 17 snapshots/notices.
  SHA-256: `06b9f176667ef899f2b3b90fea7465118d731d9eba3a4df88afc414914395c3e`.
- Dataset lock v1: `71a109f8f8525192d6c92631eb6a9345c7a79524dc4b934f7e56426570526ad7`.
- All 34 simulated trials were attempted: 17 baseline complete, six investigation
  complete, 11 investigation partial due to bounded frozen evidence. No errors.
  These are workflow checks; precision, recall and provider tokens remain unknown.
- GitHub rejects each chunk push with HTTP 403 because the account is suspended.
  Separate local commits are preserved. No deployment or npm publication occurred.

## Remaining gates

1. Resume candidate/snapshot collection after the public API budget resets;
   publish a newly versioned lock/bundle when the 50-PR pilot is complete.
2. Independently audit pilot labels and review scope, and approve a live provider,
   model and spending limit. Current authorization remains mocked tests only.
3. Use the live pilot's observed cost and execution failures to validate the
   runner, then freeze the final test set before any final model execution.
4. Audit repository/PR overlap with prior development corpora. Complete the
   1,000-PR collection, blind adjudication and paired live execution before making
   a 1,000-PR quality claim. Disclose training overlap, sample exclusions and
   bounded context. Restore GitHub account access before remote delivery.
