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
| 4 | Compare baseline and candidate with the same frozen inputs, identify any regressions, and evaluate newly selected PR-derived cases frozen before reading outputs. Keep first-attempt failures, retries, usage, and unknown costs visible. | Report source-adjudicated target detection, false warnings, safe controls, latency and usage separately. No claim of independent human validation or general production accuracy. Promote only supported improvements; record remaining misses plainly. | Pending |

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
- Step 3: this commit; all four providers receive the execution-order/remediation checks in their existing request. Unit/fixture checks establish delivery and semantics, not model accuracy; step 4 measures that separately.
- Step 4: pending.
