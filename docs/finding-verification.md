# Source-backed second pass for candidate findings

The benchmark exposed false alarms caused by missing related changes, unreachable
execution paths, incorrect runtime assumptions, intentional behavior changes and
unsafe remediation advice. The provider pipeline now makes a separate model
request to assess each nonempty set of candidate findings before returning it.
This is a model cross-check, not independent adjudication or executable proof.

## Behavior

- Enabled by default for all seven API-backed providers and their standalone CLI
  equivalents. `REVIEW_FINDING_VERIFICATION_ENABLED=false` is an operator-only
  rollback. Invalid settings fail before dispatch. Repository rules cannot
  change the setting. New hosted jobs freeze it in their encrypted review plan;
  historical plans without the field retain the original behavior.
- Empty drafts make no additional request. A nonempty group makes at most one
  additional request with the same provider/model, complete supplied diff,
  selected context, binding owner rules and candidate IDs. Read-only investigation
  also forwards the actual complete numbered `read_file` excerpts to this pass.
  Search fragments and unavailable source are not promoted to source evidence.
- The checker considers causation across related changes, actual enabled callers,
  supported inputs, observable consequences, intent versus contracts, language
  semantics and remediation postconditions. It cannot add findings, change issue
  text or change severity. A valid explicit owner-rule violation does not require
  an observable runtime failure. Removed security guards remain in scope.
- Each candidate needs exactly one verdict: `CONFIRMED`, `REJECTED` or
  `UNVERIFIABLE`. IDs bind decisions to the exact candidate set, including its
  original evidence. Missing, duplicate and foreign decisions fail validation.
- Confirmation and rejection require exact references to source actually shown.
  Confirmations need a changed-line reference. Rejections may use an unchanged
  caller or contract that contradicts the claim. If a decision cites an unknown ID,
  wrong coordinates, omitted lines or conflicting excerpts, or a confirmation cites
  no changed line, only that candidate becomes **worth a look**. The other
  decisions in the group still count. Malformed references still fail the group.
  A head, after or context label on a post-change line is accepted when the text
  matches that exact line, because context files are read at head. Pre-change
  (`before`) citations never alias. Matching source is necessary but does not
  prove the model's inference is correct.
- Unsupported or unsafe fix advice can be replaced with a bounded description of
  behavior to restore. The defect's identity, severity and source evidence remain;
  the old fix-preservation explanation is replaced. The replacement is manual
  advice, not a tested patch or an automatic edit.
- An unverifiable candidate no longer fails its group. Confirmed candidates from
  the group are published, and each unverifiable one is kept as a **worth a look**
  finding with the verifier's missing-evidence reason. Worth-a-look findings are
  listed in the summary comment, the dashboard and CLI output, and never counted in
  findings, risk scores, analytics or history. Worth-a-look **security** findings
  are also posted inline, headed "⚠️ Please check" with the reason they are not
  confirmed, because missing a vulnerability costs more than an extra comment.
  Other worth-a-look findings are not posted inline. Coverage
  still records the unverifiable count and PARTIAL status. The setting is frozen
  with each review plan; plans saved before it existed keep the old behaviour.
- A `SECURITY` candidate the verifier rejects is not dropped: it is kept as worth
  a look, its uncertainty starting "The second check disputed this security
  finding:", and counted as `disputedSecurity` (also in `rejected`). Other rejected
  candidates are dropped. With worth-a-look findings switched off, a disputed
  security finding is dropped like any rejected one.
- Each verdict, its reason and its outcome (confirmed, worth a look or dropped) is
  reported to the `onVerificationDecisions` observer. The benchmark runners save
  these as `verificationDecisions`, so keep/drop policies can be rescored offline
  (`security-score.cjs --with-dropped true`).
- **Security label.** Each verdict may say the defect has security impact (input from outside the program's
  control can trigger a bypass, a data leak, a crash, unbounded memory or CPU, or an endless loop) and name the
  weakness. A confirmed or undecided candidate is then labelled `SECURITY`, with the weakness appended to its
  issue. The verifier can only add the label: a `SECURITY` finding is never relabelled, and a rejected candidate
  is never labelled. Counted as `securityLabelled`. The first pass is also told that denial of service from
  outside input is a security defect.
- **Missing-code check.** An undecided verdict may name up to 3 functions, methods or types whose definitions
  would decide it. With `REVIEW_MISSING_CODE_CHECK_ENABLED` (default `true`, frozen in each review plan; plans
  saved before it existed never use it), the worker looks them up at the reviewed commit
  (`definition-lookup.ts`: per-language patterns, the owner's file first, base types followed up to two levels,
  at most 40 reads and 24 KB of excerpts). It uses the same path rules as investigation reads: no secret-looking,
  ignored, hidden or oversized files. The verifier then checks only those candidates once more, with the
  excerpts, which it may cite. There is at most one extra request per group. The lookup result and the answer are
  saved together as the `VERIFY_MISSING_CODE` paid step, so a replay neither looks up nor dispatches again. An
  empty or failed lookup, or a second request that would exceed the prompt budget, leaves the first verdicts.
  Reported as `missingCode: { candidates, excerpts, decided }`.
- **Prompt caching (Claude).** The instructions shared by every review are sent as a cache-marked block, with
  owner rules, guidance and conventions in a separate uncached block. The prompt text does not change.
- `REVIEW_POSSIBLE_FINDINGS_ENABLED=false` restores the previous fail-closed
  policy: an unverifiable candidate fails its group with
  `ai-finding-verification-incomplete` and no candidates from that group are posted.

## Budgets, receipts and presentation

The additional request adds provider usage and latency. Its real usage flows
through the existing observer. The complete second request must fit the provider's
existing prompt-byte budget; source and candidates are never silently truncated.
Byte limits are not provider token-limit guarantees. Rate limits, response
truncation and provider failures remain failures; there is no fallback to posting
the draft.

Hosted drafts and verifier responses have separate encrypted paid-step receipts
inside the group receipt. A rate-limited verifier can be retried by the existing
queue policy without generating the already-saved draft again. An unknown outcome
is never automatically replayed. Access/cancellation checks run again before
dispatch. Investigation verification is a separate request after its existing
bounded investigation loop; its usage is not hidden in the investigation count.

Coverage stores numeric confirmed/rejected/unverifiable counts and restores them
on replay. Dashboard, GitHub summary and CLI text disclose the counts. Rejected
claims, source text and raw verdicts remain in encrypted hosted checkpoints rather
than numeric coverage metadata. The local CLI exposes counts but does not provide
the hosted durable-request guarantee.

## Scope and evaluation

This step assesses reported candidates. The verifier itself cannot discover a bug
omitted by an empty draft, guarantee a safe remedy, or guarantee a correct verdict.
The separate opt-in [additional search](additional-review.md) can propose further
candidates, including after an empty draft, before this check.
Missing context can cause more explicit failures. The checker uses the reviewer's
provider/model, so errors can be correlated.

Existing subscription-only AACR, paired Codex and Claude Code domain benchmark
adapters call the legacy `reviewResponse` method directly and do not silently
acquire this pass.
Their frozen prompts, session budgets, checkpoints and published results remain
historical evidence. Delegation to an interactive coding agent likewise does not
constitute an enforced second provider request. A subscription comparison needs a
separately versioned adapter and preregistered session budget.

Offline tests exercise candidate completeness, exact-source validation, preserved
security/rule findings, remedy replacement, uncertainty disclosure, real provider
adapter wiring, tool excerpts, cancellation, separate paid receipts and replay.
Mock verdicts test the protocol, not model correctness. They do not establish that
the historical benchmark false positives are now eliminated.

Before claiming an accuracy improvement, freeze a new live cohort with both known
mistake patterns and unused bug/control pairs. Compare delivered known-bug recall,
unsupported comments, correct-control false-warning rate, failures, uncertainty,
latency and total usage. Adjudicate candidates and inspect missed bugs independently.
Keep all historical failures and do not count a failed or unverifiable control as
a successful clean review. No live calls, deployment or npm publication accompany
this implementation.

## Deployment

Build and deploy the backend API and worker together, and deploy the dashboard
component for the new coverage display. No schema migration is required. The
production Compose setting defaults to true. Rebuild and separately publish the
standalone CLI to distribute its shared provider change; the current published
archive is not updated by editing this checkout.

## Offline verification results

- Backend build passed; full backend suite after integrating GitLab updates:
  2,823 passed, 84 skipped. The skipped
  external-service checks do not establish deployed database/queue behavior.
- Frontend suite: 300 passed; frontend TypeScript check passed.
- Standalone CLI build passed; full CLI suite: 59 passed.
- General, AACR and PR-scale benchmark checks: 265 passed.
- Packed CLI installed outside the checkout and passed the package smoke check
  with an injected provider and real scanner workers, without model requests.
- Git whitespace checks passed. No live model requests were made. These results
  validate implementation behavior, not a reduction in semantic false positives.
