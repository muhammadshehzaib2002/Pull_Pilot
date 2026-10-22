# Domain review follow-up after context selection

Report finalized 2026-10-23. This completes the 97-case domain phase left open
by the [two-case context-selection check](review-quality-context-selection-20261022.md).

All **97 planned cases were attempted once**: 89 reviews succeeded and eight
failed. Delivered reviews detected **44 of 50 known bugs** and produced **six
unsupported warnings on five correct controls**. Attempted-case recall and
adjudicated comment precision were both 88%. These are development-set results,
not a production accuracy claim or independent human validation.

## Results

| Domain | Attempts | Successful | Failed | Known bugs detected | Incorrect comments |
| --- | ---: | ---: | ---: | ---: | ---: |
| Payments | 17 | 11 | 6 | 5 / 10 | 2 |
| Orders | 20 | 19 | 1 | 9 / 10 | 0 |
| Products | 20 | 19 | 1 | 10 / 10 | 3 |
| Database | 20 | 20 | 0 | 10 / 10 | 1 |
| Tests | 20 | 20 | 0 | 10 / 10 | 0 |
| Total | 97 | 89 | 8 | 44 / 50 | 6 |

All 44 buggy cases with successful reviews had their target detected. The six
undelivered bug cases remain in the 50-bug recall denominator. Two correct
controls also failed: an empty failed response supplies no evidence of safety
or reduced noise. Among the 45 successfully reviewed controls, five had false
warnings; 40 had none. There were 50 returned findings, all adjudicated, with no
duplicates or additional confirmed bugs.

## Failed reviews

| Case ID | Failure |
| --- | --- |
| `seed-payments-client-amount-clean` | HTTP 429, token rate limit |
| `seed-payments-retry-idempotency-bug` | HTTP 413, estimated request 8,017 tokens exceeded the provider's 8,000-token limit |
| `seed-payments-signature-bypass-bug` | Evidence rejected: `reference-not-changed` |
| `seed-payments-declined-as-paid-bug` | Evidence rejected: `reference-not-changed` |
| `seed-payments-out-of-order-webhook-bug` | Evidence rejected: `reference-not-changed` |
| `seed-payments-webhook-replay-bug` | Evidence rejected: `reference-not-changed` |
| `seed-products-variant-price-clean` | Evidence rejected: `reference-not-supplied` |
| `seed-orders-create-retry-bug` | Evidence rejected: `reference-not-changed` |

The initial pacing underestimated provider reservations and stopped after four
attempts, including three consecutive failures. Those attempts were preserved.
A continuation plan was saved before dispatching the remaining 93 cases, using
65 seconds between requests. It treated citation failures as review failures,
without treating them as evidence of provider unavailability. No failed case
was replayed, no provider or key was switched, and no prompts, limits, inputs
or production implementation were tuned during the evaluation. Pacing cannot
repair an individually oversized request.

## Source and remedy audit

Each returned finding was checked against its concrete trigger, diff, supplied
contract and authored proof. Decisions retain exact input and finding hashes.
Keyword matches did not assign verdicts. This was a Codex source/contract audit;
blinded independent human review remains pending.

All 44 valid findings had a supported primary remedy. The six unsupported
findings assumed callers or inputs absent from the supplied contract:

- Partial refunds: missing/nonnumeric refunded state and callers matching an
  old error string produced two unsupported compatibility claims.
- Variant stock: a missing variants array was assumed without a supported
  producer or caller.
- Cache invalidation: an absent cache was assumed. Optional deletion could
  silently bypass required invalidation; requiring a valid cache is compatible.
- Free-price filtering: null, false, empty-string and NaN limits were assumed,
  although the supplied contract distinguishes omitted limits from numeric zero.
- Cursor pagination: an omitted cursor ID was assumed. The proposed
  timestamp-only fallback would skip tied rows. The explanation also overstated
  SQLite NULL behavior: `(2,5) > (1,NULL)` is true, while `(1,5) > (1,NULL)` is
  NULL, verified with disposable in-memory SQL.

Four false findings had unsupported remedies; two included an unsafe
alternative (cache invalidation and cursor pagination). These were suggestions,
not applied changes. Valid primary remedies were supported by safe source and
authored checks; that does not certify every optional alternative as a complete
production patch. For example, explicit cleanup instead of foreign-key cascade
would need atomic coverage of every deletion path.

The 50 authored domain proofs, one corpus-integrity check and seven async checks
passed (58 checks total), and the backend build passed. SQL checks used disposable in-memory databases.
Model-generated code and third-party fixture code were not executed.

## Matched historical comparisons

The exact model inputs match the frozen historical inputs. Whole-cohort
delivery still matters: the cached 97-case baseline delivered 95 reviews and
49 target detections, versus 89 reviews and 44 detections here. Failed reviews
were retained in both reports.

For semantic comparison, use only cases successfully reviewed on both sides:

| Comparison | Matched successful cases | Previous targets | Current targets | Previous false comments | Current false comments |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full cached baseline | 87 | 43 / 44 | 44 / 44 | 6 | 6 |
| Recent partial candidate | 32 | 16 / 16 | 16 / 16 | 1 | 3 |

Against the full baseline, precision on the matched subset was 88.2% before
and 88.0% here; the baseline included two additional confirmed findings outside
the target labels. Against the recent partial candidate, precision was 94.1%
before and 84.2% here. The results do **not** establish a general reduction in
incorrect warnings. A failed control receives no noise-reduction credit.

These are differently dated cached comparisons, including the baseline's
preserved recovery history, rather than randomized contemporaneous runs. The
current dedicated `GROQ` adapter also differs from the legacy `GROK` adapter
configured to call Groq. Many small domain contexts already fit within the
allowance. Do not attribute all observed differences to context selection.

## Reproduction and provenance

The frozen plan used candidate commit
`1b8476e422e68798cf4e00e51483bfd282e274bd`, one repetition per case, the
existing Groq endpoint and `openai/gpt-oss-120b`. Settings were a 16,000-byte
prompt allowance, 8,192 maximum output tokens and 90-second request timeout,
with SDK retries disabled. Labels and expected answers were not sent to the
model. Existing credentials stayed local and were not copied into artifacts.

- Implementation SHA-256:
  `8e2c3a396c9e07e22c1968bd8e7b5875e9ce3b6bd476b65a693fc9073351f8c4`
- Lockfile SHA-256:
  `e45488b6bf68215163157424867486a1b23ae408b5da936d0e143ffd51a7df80`
- Corpus SHA-256:
  `857fc05536484fd69670c812257b1d874cb397099354e800bf2dec1448520348`
- Aggregate run ID: `7fdd0f46-7678-4ea9-980e-9c2c62f84fc2`.

Local ignored evidence is under
`.benchmark-runs/context-selection-domain-20261022/`: `plan.json`,
`session-initial.json`, `continuation-plan.json`, `session.json`, the original
`parts/*/run.json` files, `decisions.json`, `labels.json`, `report.json`,
`report.md`, `summary.json`, and `comparison-baseline/` and
`comparison-recent-partial/`. Historical committed predictions were unchanged.
`finalize.cjs` verifies original attempt hashes, input hashes, implementation,
lockfile, model and complete adjudication before regenerating scores. Running
it makes no model requests.

Median successful review-core duration was 1.87 seconds; p95 was 4.09 seconds.
These exclude pacing and deployed queue/GitHub delivery. Monetary cost remains
unknown because no verified current pricing was supplied; unknown is not zero.
This known, small authored development set is not a fresh holdout or a measure
of general production accuracy.

## Next work

1. Improve evidence generation for removed guards and supplied context, using
   server-generated references for valid before/after lines while retaining
   strict validation. Six reviews currently fail citation validation.
2. Require demonstrated supported inputs and callers before reporting a
   compatibility bug. Check remedies against the supplied behavior, especially
   cache invalidation and pagination guarantees.
3. Fit requests to provider token limits before dispatch, separately from
   byte limits and pacing. The first two quota-related failures stay recorded.

Verify these changes on a separately frozen follow-up and a fresh holdout before
making a broad reliability or accuracy claim.
