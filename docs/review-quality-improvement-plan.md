# Review-quality improvement plan

Started 2026-10-19. The owner authorized sequential implementation, validation,
commits, and pushes to `origin/master`. Each completed implementation step is
pushed before the next starts. No force pushes or rewriting published history.

## Baseline

`46f3e7e` is already on GitHub. It preserves the 97-case domain audit (49/50
target detections, seven unsupported warnings, two additional valid findings),
the six-case PR-derived evaluation (2/3 targets), original failures, and separate
recoveries. These are source-audited development results; human review remains
pending. Those examples are now development cases, not an untouched holdout.

## Sequence and acceptance checks

| Step | Implementation | Validation before commit/push | Status |
| --- | --- | --- | --- |
| 1 | Supply bounded, line-numbered changed-file source around diff hunks, reusing the exact-head import-index contents. Keep related callers/types/tests and disclose missing/truncated source. | Hidden-outside-hunk state becomes visible; combined prompt/file limits hold; ignored/unavailable source stays excluded; no extra source downloads; context/provider/worker regressions and backend build pass. | Implemented; 515 focused tests passed, 7 DB checks skipped; backend build passed |
| 2 | Add a versioned model evidence envelope: supported trigger, before/after consequence, source references, and a behavior-preserving remediation explanation. Validate references against supplied source; distinguish validated coordinates from semantic correctness. | Forged/out-of-context references and malformed new envelopes fail explicitly; legacy saved findings remain readable; removed-line and general-summary findings remain possible; deterministic scanner findings are unaffected; all provider contracts and build pass. | Implemented; 914 focused checks passed, 7 DB checks skipped; backend build passed |
| 3 | Add explicit execution-order and remediation review steps with paired asynchronous and invariant-preservation development checks. Avoid keyword suppression and blanket null-safety claims. | Counter/state placement across await, safe ordering controls, ordinary string coercion, historical-price preservation, and mandatory cache invalidation are covered; provider/response/scanner regressions pass. | Implemented; full backend 2,058 passed / 79 DB checks skipped; 132 benchmark checks passed; backend build passed |
| 4 | Compare baseline and candidate with the same frozen inputs, identify any regressions, and evaluate newly selected PR-derived cases frozen before reading outputs. Keep first-attempt failures, retries, usage, and unknown costs visible. | Report source-adjudicated target detection, false warnings, safe controls, latency and usage separately. No claim of independent human validation or general production accuracy. Promote only supported improvements; record remaining misses plainly. | All planned first attempts retained. Development: 8/8 targets, two unsupported comments, two failed controls; matched successful noise 5 to 2. Fresh candidate: 0/4 successful, all HTTP 413; final request 9,624 tokens against 8,000 allowance. Safe async pair regressed. Acceptance targets remain unmet; no promotion or general accuracy claim. |

## Implementation boundaries

- Existing source ownership, ignore rules, cancellation, network budgets,
  encrypted source caching, and exact-commit selection remain authoritative.
- Context excerpts do not supply inline anchors or override owner rules.
- Matching source references establishes coordinates, not that the model's
  inference is true. Missing callers alone do not establish malformed input.
- Existing deterministic security/rule checks must not be suppressed by model
  evidence validation. Existing findings and delivery receipts remain readable.
- Suggested fixes remain manual advice. No customer code or tests are executed
  automatically and no remediation is applied to a customer's repository.
- Live evaluation continues the established Groq-hosted benchmark configuration;
  credentials stay in the ignored benchmark environment. No new OpenAI key or
  provider migration is needed for this work. Stop on upstream limits rather
  than repeatedly spending calls, and retain failures if a phase cannot finish.
- Baseline input/label files remain unchanged. Additional context experiments
  use a separate, disclosed input version; they are not presented as identical
  inputs to the old diff-only runs.

## Completion targets

Preserve existing development detections, materially reduce the seven unsupported
warnings, and detect the known async regression without flagging its safe pair.
These are empirical targets, not guarantees from passing unit tests. Any unmet
target stays open in the final comparison. Fresh PR results are reported even
when unfavorable. No rollout or reduction-in-noise claim is inferred from mock
provider tests alone.

## Push record

- Planning: `63600c2` pushed before implementation. GitHub redirected the repository to `muhammadshehzaib/Pull_Pilot`; origin now uses that canonical URL.
- Step 1: `ce8e926` pushed; 515 focused checks passed, 7 DB checks skipped, backend build passed.
- Step 2: `4057f40` pushed; 914 focused checks passed, 7 DB checks skipped, backend build passed. Semantic correctness is not certified by citations; legacy unversioned output remains unmarked.
- Step 3: `dcd4a76` pushed; all four providers receive the execution-order/remediation checks in their existing request. Unit/fixture checks establish delivery and semantics, not model accuracy; step 4 measures that separately.
- Step 4: this commit; 143 offline benchmark checks passed. Frozen corpora, original failures, explicit source audits, failure-aware paired comparisons and reproducibility checks are included. See [results and limitations](review-quality-comparison-20261019.md). The original 97-case baseline is preserved; this batch does not remeasure all 97 cases. Backend source remains frozen at the previously validated step 3 implementation (2,058 backend tests passed, 79 DB checks skipped; build passed).

## Remaining sequence

1. Fit requests to the configured provider's allowance while preserving changed
   source and related context. The new source/evidence instructions materially
   increase prompt size; pacing cannot fix a request larger than its allowance.
2. Correct the safe async-control warning and remaining missing-variants
   hypothesis. Require supported behavior and check suggested fixes; matching
   source lines alone is insufficient. Investigate the malformed response
   without replaying paid calls automatically.
3. Re-run the broader domain evaluation after those changes, and freeze new PRs
   before reading outputs. The two confirmation PRs inspected here are now
   development cases. Obtain the owner's independent human audit separately.

These items remain open; implementing the earlier steps is not evidence that
all review-quality issues have been solved.

## Follow-up batch authorized 2026-10-19

The owner asked to implement the remaining sequence, testing and pushing each
step before starting the next. Historical failed runs stay unchanged.

| Step | Work | Acceptance before its push |
| --- | --- | --- |
| 5 | Configurable request budgeting, complete diff/rules preservation, bounded context selection, exact rendered-evidence coverage, and clear local oversized-request failures. | No source/reference accepted from omitted context; multibyte input, oversized mandatory input and all provider paths covered; recovery reviews distinguished from fresh validation. |
| 6 | Improve async rejection/position reasoning and supported-input reasoning; verify remediation against the contract without keyword suppression. | Paired rejection/order and malformed-input controls; focused provider/evidence tests; preserve valid findings and fail explicitly on malformed answers. |
| 7 | Check suggested fixes against required behavior, including index position, snapshot prices, literal search and mandatory cleanup. | Unsafe remedies have explicit counterexamples; guidance remains general, without hidden fixture IDs or automatic customer-code execution. |
| 8 | Freeze the final implementation and evaluation plan; run the full 97-case domain set and new PR-derived cases. | Keep first attempts and failures, source-adjudicate every returned finding, report successful-control coverage, preserve provider usage/unknown costs, and disclose incomplete runs or unmet targets. Human validation remains separate. |

Live evaluations continue the existing Groq setup. Pacing is based on observed
allowances, not blind retries; upstream failures are retained. No deployment or
provider-account purchase is included.

- Step 5 implemented: request-byte caps for all four providers, bounded optional
  context, compact shared output instructions, and request-local citation
  coverage. 321 focused checks and backend build passed. The ky recovery reached
  HTTP 200 at 14,775 prompt bytes but failed response validation; accuracy remains
  unproven. See [request budgeting](review-request-budget.md).
- Step 5 pushed as `62838f2`; 143 benchmark checks also passed.
- Step 6 implemented: distinguish source-position indexes from successful-item
  counts; trace rejection/stop behavior; distinguish supported inputs from
  incidental old-code tolerance. Fixed validation codes identify malformed JSON,
  envelope, finding shape, evidence text and source-reference failures without
  preserving model/source text. 450 focused AI checks, 13 semantic controls and
  backend build passed. Model accuracy is measured after the final freeze.
- Step 6 pushed as `98b621b`.
- Step 7: require the proposed behavior to survive the same trigger, a valid
  boundary/control case and any relevant async interleaving. When a code example
  cannot be supported, retain a valid defect with bounded behavioral advice.
  Zero-price and literal-search counterexamples complement the existing cache,
  historical-price and async controls. These checks do not execute or apply
  model-proposed patches, and prompt delivery tests do not prove model accuracy.
- Step 7 validation: 2,076 backend checks passed, 79 database checks skipped;
  145 offline benchmark checks and backend build passed. This is the production
  implementation freeze for the next evaluation batch.
- Step 7 pushed as `ecd68b4`. Before final evaluation, source-budget inspection
  found unused related-file allowance could cause otherwise fitting source
  blocks to be omitted. A budget-only follow-up reuses that unused share while
  reserving callers/contracts; 451 AI checks and build passed. The earlier
  diagnostic is retained against its original implementation, not relabeled as
  a final-candidate attempt. The final freeze moves to this follow-up.
- The `e698bb8` evaluation cohort is preserved as a partial diagnostic batch:
  20/97 domain cases, both known async cases and all four new PR cases attempted.
  It stopped after repeated invalid extra citations were diagnosed. The model
  is now asked for one exact changed-cause reference; strict validation and
  legacy response compatibility remain. 451 AI checks and build passed. A new
  freeze and newly selected PRs will precede the renewed domain run.
- Citation correction pushed as `257323c`; renewed inputs/plan pushed as
  `1696224`. The implementation remained frozen. All four fresh and both known
  async cases completed; the domain run stopped at HTTP 429 after 41/97 cases,
  with retry-after 1,651 seconds. The 56 unattempted cases remain open.
- On 37 shared successful domain reviews, both versions detected 21 targets and
  unsupported comments changed from 4 to 2. Candidate delivery is 21/22 targets
  across the 41 attempts, including an ownership finding rejected for an
  unchanged-line citation. The known async criterion remains unmet; both fresh
  controls received false terminal-counter warnings. See the
  [renewed report](review-quality-followup-v2-20261019.md). No promotion or stable
  noise-reduction claim is established. Independent human review is pending.
- Final checks for the renewed snapshot: 2,077 backend tests passed, 79 DB checks
  skipped; 159 benchmark checks and backend build passed. Offline rendering also
  confirms the byte profile cuts the index-position declaration out of the
  known async pair's related type file. Preserve essential contracts when
  selecting context before claiming that async reasoning is repaired. The
  owner's choice on provider capacity remains pending; no further paid calls
  are made while the observed quota blocks continuation.
