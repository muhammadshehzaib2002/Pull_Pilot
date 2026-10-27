# Investigation retrieval: live pilot and offline follow-up

The live Codex pilot exposed bounded investigation coverage. The subsequent code
change improves retrieval within the existing limits. These are separate forms
of evidence; the offline probe is not another AI review or an accuracy score.

## Original live pilot, before the retrieval change

All 17 frozen PRs were attempted in both modes through ChatGPT-signed-in Codex
(`gpt-6.1-sol`, medium reasoning), with API-key fallback disabled. There were
75 confirmed model sessions and 75 controlled read-only tool calls, over 13.2
minutes. Personal allowance snapshots and raw receipts stay private.

| Outcome | Baseline | Investigation |
| --- | ---: | ---: |
| Reviews attempted | 17 | 17 |
| Complete | 17 | 6 |
| Partial | 0 | 11 |
| Failed/unconfirmed | 0 | 0 |
| Unadjudicated candidate findings | 1 | 2 |
| Median review-core time | 10.0 s | 21.7 s |
| p95 review-core time | 45.7 s | 134.2 s |

Both modes reported a Kotlin generic-return-type inference concern.
Investigation also reported a Ruby routing compatibility concern. The Ruby
change intentionally rejects some invalid UTF-8 inputs; the intended compatibility
boundary needs adjudication. No citation validation failures occurred. Precision
and recall remain unavailable without independently established truth/verdicts.

Investigation partial reasons overlap: output limits (5 reviews), unavailable
tools/files (6), source limits (4), partial searches (3), and a turn limit (1).
Discovery also changes grouping. The subscription adapter transports controlled
tool actions across fresh CLI sessions; it does not measure a hosted provider's
native tool protocol. See [numeric pilot report](live-pilot-report.json) and
[methodology](../../../docs/codex-subscription-pilot-20261027.md).

## Offline source-access probe, after the change

On each frozen PR, perform a deliberately unsuccessful broad literal search,
then request lines 1-20 of the lexicographically first saved changed-source file
matching the probe's source-extension selector. Target selection uses paths and
source availability, never model predictions or bug labels. Fourteen PRs have a
saved target eligible for this check; the other three stay explicitly outside
its readable-target denominator.

| Probe result | Baseline at `ed970ee` | Candidate |
| --- | ---: | ---: |
| Readable targets after broad search | 6 / 14 | 14 / 14 |
| Source lookups | 448 | 296 |
| Lookups for unavailable bodies | 257 | 0 |

This is a deterministic source-access stress trace, not a replay of the live
model calls or a measurement of full investigation completion. It establishes
that targeted reads remain possible after broad search, using changed-file
priority, reserved read capacity and known-missing-body metadata. It does not
show that the 11 previously partial model reviews now complete, or that additional
findings are correct. Missing frozen source is not reconstructed or fetched from
the current network.

The [probe report](report.json) preserves per-case input hashes, selected paths,
lookup counts and the candidate implementation hash. [probe.cjs](probe.cjs)
executes only repository-owned retrieval code; upstream snapshots are text.
To reproduce after restoring the existing pilot bundle and building the backend:

```powershell
node benchmarks/backend-snapshot.cjs ed970ee .benchmark-runs/retrieval-baseline-fresh
node benchmarks/evaluations/investigation-retrieval-20261027/probe.cjs .benchmark-runs/retrieval-baseline-fresh .benchmark-runs/retrieval-probe-fresh
```

Use fresh output directories. The baseline snapshot validates compiled sources
and dependency-lock identity. A new candidate implementation has a new hash and
must be recorded separately. The frozen pilot remains incomplete against its
50-PR collection target and is not a representative production sample.
