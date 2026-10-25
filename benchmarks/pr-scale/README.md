# Multilingual PR evaluation

This is a separate runner for original-direction historical PRs. It does not
rewrite or re-label the older authored/reversed-fix benchmark results.

Target: **1,000 final-test PRs across 12 languages**, plus a separate **50-PR
development pilot** from different repositories. See [the protocol](protocol.json)
and [implementation plan](../../docs/benchmark-1000-plan.md).

## Current data, not accuracy claims

The initial pilot manifest contains 150 candidates and 17 frozen PR snapshots
across 10 languages. The 50-PR pilot is incomplete; the 1,000-PR final holdout has
not been collected or evaluated. GitHub's unauthenticated request budget paused
collection. All labels remain `UNADJUDICATED`. No live AI requests were made.
The separate final-test manifest currently has 88 metadata-only Python
candidates and zero frozen PRs; it is incomplete and unbalanced. Its last receipt
reports zero public API requests remaining. This candidate count is not a
completed 1,000-PR dataset or an accuracy result.

`pilot-inputs.v1.json.gz` is a portable, compressed JSON bundle, not executable
code. It contains original PR diffs, exact-head source inventory, bounded source
bodies, hashes and pinned repository license notices. Each source retains its
original license; the bundle does not relicense third-party code. The adjacent
receipt records its SHA-256, size, case count and dataset fingerprint.

Large cache/source objects stay in ignored `.benchmark-datasets/`. PR provenance,
exclusions, the immutable pilot lock and this small initial bundle are committed.
Later/larger bundles should be versioned separately rather than overwriting v1.

## Restore and inspect (offline, no model credentials)

From the repository root, with Git, Node and project dependencies installed:

```powershell
node benchmarks/pr-scale/bundle.cjs restore benchmarks/pr-scale/data/pilot-inputs.v1.json.gz .benchmark-datasets/pr-scale
npm.cmd run build --workspace=backend
node benchmarks/pr-scale/run.cjs --lock benchmarks/pr-scale/pilot-lock.v1.json --mode plan --out .benchmark-runs/pr-pilot-plan
node benchmarks/pr-scale/run.cjs --lock benchmarks/pr-scale/pilot-lock.v1.json --mode mock --max-requests 5000 --max-cases 50 --out .benchmark-runs/pr-pilot-mock
node benchmarks/pr-scale/report.cjs --lock benchmarks/pr-scale/pilot-lock.v1.json --run .benchmark-runs/pr-pilot-mock/run.json --store .benchmark-datasets/pr-scale --out .benchmark-runs/pr-pilot-mock
```

Mock mode runs production grouping, rules, scanners, context discovery and the
tool loop with a simulated provider. It records no provider-reported tokens and
always withholds model precision/recall. A successful mock run proves workflow
execution, not bug detection. Plan mode dispatches no model at all.

## Continue collection (public network only)

```powershell
node benchmarks/pr-scale/collect.cjs --split pilot --stage all --limit 150 --max-requests 55
```

Successful API/raw reads and frozen snapshots are reused. Rate limits pause
collection without retry loops or credential borrowing. Resume after GitHub's
reported reset. `collectionRuns` records counts, stop reason and reset metadata.
The CLI exits 2 when paused and 1 on a collection error; a finished batch does
not imply the entire language quota was collected.
Do not run collectors concurrently against the same manifest/store.

The collector deliberately fetches extra candidates before code review:
documentation-only/mismatched-language changes, incomplete patches, sensitive
paths, more than 100 changed files and diffs over 64 KiB are recorded as excluded.
These are real sampling limitations. The sample is not representative of all PRs.
No model findings influence replacements. No candidate is assumed buggy or clean.

`--split test --stage discover` prepares candidates for the 1,000-PR pool;
`--stage snapshot` freezes them in bounded resumable batches. Final repositories
are disjoint from the development pilot and the per-repository share is capped.
Audit overlap with any additional prior development corpora before treating this
pool as an untouched holdout. Repository-primary-language hints are verified by
changed source paths; mixed-language counts remain in the snapshot.

Once a later collection batch is ready, create a **new** lock/bundle filename:

```powershell
node benchmarks/pr-scale/freeze.cjs benchmarks/pr-scale/pilot-manifest.json .benchmark-datasets/pr-scale benchmarks/pr-scale/pilot-lock.v2.json
node benchmarks/pr-scale/bundle.cjs create benchmarks/pr-scale/pilot-lock.v2.json .benchmark-datasets/pr-scale benchmarks/pr-scale/data/pilot-inputs.v2.json.gz
```

Partial locks explicitly say `complete: false`. The programmatic `freeze` API
supports `requireComplete: true` for a publication gate enforcing every language
quota. A final-test result must disclose missing/unattempted PRs.

## What the paired runner measures

Baseline gets the frozen diff, bounded changed-source excerpts and up to four
preselected related source files. Investigation gets the same frozen PR, model
and binding rules, production automatic discovery, and bounded read-only tools.
Neither variant sees PR descriptions/comments, labels, later commits or the
collector's HTTP cache. All reads are confined to the frozen snapshot.

Automatic discovery is as supported by the product: JS/TS, Python, Go and
Java/Kotlin. Other languages can use tool-driven reads without equivalent import
resolution. Section selection outside JS/TS uses the existing fallback. Only 24
source bodies per PR, 64 KiB per file and 1 MiB total are frozen in this initial
recipe; missing source and truncated inventories reduce coverage. This is a
bounded snapshot experiment, not a complete live-repository investigation.

Discovery can change grouping. Group/rule receipts, source coverage, per-request
usage, wall time and dispatch reservations are recorded. A future same-context
tools-off ablation can isolate tool-loop effects from discovery/grouping effects.
No queues, PR comments, customer vault, behavioral execution or hosted database
checkpoints are benchmarked. Snapshot caches are per-case and in memory.

## Live execution is a separate gate

The present work is authorized for mocked tests only. A later live run requires
an explicit provider/model, benchmark-only credentials, independently sourced
pricing, a request limit and a positive USD spend threshold. The runner reads
only `.env.benchmark`; it never reads production `.env` or customer vaults.

The request cap reserves one dispatch per baseline group or at most five per
investigation group. Errors retain their worst-case reservation. Completed
requests are checkpointed; an interrupted `STARTED` record becomes `UNCONFIRMED`
on resume and is never automatically replayed. Increasing a request limit is
recorded in budget history. Changing model, input, implementation, rule settings
or pricing requires a separate cohort/output directory.

The USD threshold is checked after each group, not a provider-side hard billing
cap. One group may exceed it. Missing usage/rates stop further live dispatches
instead of being treated as zero cost. Provider-side billing limits are still
needed for a strict account-level currency ceiling. Token/cost estimates are
not invoices. Do not publish mock token counts as observed provider usage.
The stopping calculation uses a separately named conservative spend bound that
charges all known input at full price if cache metadata is absent; observed cost
stays unknown. Unconfirmed group dispatches, missing per-request usage, unknown
input/output counts or cache creation remain unbounded and stop further calls.
An explicit model name is recorded; a provider-controlled alias may still change
its underlying version. Preserve any returned model/version metadata and disclose
unreported alias resolution when publishing a live comparison.

## Independent adjudication

The report command creates a blinded `judge-packet.json`, a separate
`mapping.private.json`, and a pending `labels.json` template in the run directory.
Keep the mapping away from the reviewers until their independent pass is saved.
Each finalized truth/judgment requires two distinct declared reviewer IDs and
supporting reasons/evidence; software cannot verify the humans' independence.

Truth entries describe a concrete changed defect with `id`, `path`, `line`,
`trigger` and `evidence`; `complete` means reviewers covered the supplied scope,
not that the entire upstream project is bug-free. Judgments distinguish target
true positives, false positives, duplicates, additional valid defects and
non-bug advice. Ground truth and tool findings must be independently checked.

Re-run reporting with `--labels path/to/adjudicated-labels.json`. Pending truth,
judgments, unattempted reviews and simulations withhold final accuracy fields.
Failed reviews stay in known-bug delivery denominators when truth is complete.
Reports include per-language results and a seeded PR-level paired bootstrap for
the difference in known-bug recall when an adjudicated live cohort is available.
Repeated comments are not independent PR observations. Model training overlap
with these public repositories remains possible and must be disclosed.

## Validation

```powershell
node --test benchmarks/pr-scale/*.test.cjs
npm.cmd run benchmark:test
```

GitHub API references: [public PR listing](https://docs.github.com/en/rest/pulls/pulls#list-pull-requests),
[tree API](https://docs.github.com/en/rest/git/trees#get-a-tree),
[rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).
