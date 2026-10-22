# Renewed review-quality evaluation — 2026-10-19

The implementation fixes are pushed, but review quality is **not solved**.
The domain run stopped at a provider rate limit after 41 of 97 cases; the known
async pair and fresh controls still expose incorrect reasoning and unsafe advice.

## What was changed

Request-byte budgeting, bounded optional context, exact rendered-source citation
coverage, supported-input/async reasoning and remediation checks were implemented
and pushed separately. The subsequent citation correction requests one exact
changed-cause reference instead of optional extras that caused validation failures.
Validation remains strict; no malformed findings are silently salvaged.

The [earlier partial cohort](review-quality-followup-20261019.md) and all original
failures remain unchanged. The renewed implementation is pinned at `257323c`;
`1696224` adds the frozen inputs without changing production code. Its
[preregistered plan](../benchmarks/evaluations/quality-followup-v2-20261019-plan.json)
fixes input hashes, one repetition, Groq `openai/gpt-oss-120b` and a 16,000-byte
Grok-adapter prompt profile. Bytes are not tokens or a guarantee of provider
acceptance. The case-order seed does not make model responses deterministic.

## Domain results: partial, source-audited

| Metric on the same 41 attempted inputs | Cached baseline subset | Candidate |
| --- | --- | --- |
| Successful / failed | 39 / 2 | 39 / 2 |
| Delivered target bugs | 22 / 22 | 21 / 22 |
| Unsupported comments | 5 | 2 |
| Adjudicated comment precision | 81.5% | 91.3% |

Only **37 reviews succeeded on both sides**. On those cases, both detected all
21 targets; unsupported comments changed from **4 to 2**, and precision from
84.0% to 91.3%. Both remaining warnings assume missing product-variant arrays
without a supplied supported-input path. Failed and unattempted controls receive
no noise-reduction credit. These are development fixtures and one stochastic
pass against a cached, differently dated baseline; no stable reduction or
isolated prompt-causality claim is established.

The candidate's ownership-regression review failed because its reference cited
an unchanged operation rather than the removed guard. The stale-cache control
received HTTP 429. At 02:08:09 UTC the provider supplied `retry-after: 1651`
(27 minutes 31 seconds). Its exact quota category was not retained and is not
inferred. The run stopped before dispatching another case. **56 selected domain
cases remain unattempted**, including important previously noisy controls.
The full archived 49/50 baseline is preserved separately; it must not be compared
directly with this candidate's 21/22 partial denominator.

See the [paired comparison](../benchmarks/results/quality-followup-v2-20261019/domain-comparison.json),
[candidate report](../benchmarks/results/quality-followup-v2-20261019/candidate-domain/report.md)
and [matched baseline subset](../benchmarks/results/quality-followup-v2-20261019/baseline-paired/report.md).

## Async and fresh PR results

The previously inspected p-map #88 pair remains unsuccessful: the candidate
returned no finding for the real settlement-order regression and flagged the
correct capture-before-await version. Its proposed move after `await` restores
the actual bug. The async acceptance target is unmet.

An offline replay of the frozen renderer confirms another limitation: the
16,000-byte profile truncates the related type file before the declaration that
defines the index as the source-array position, on both sides of that pair.
The budget is enforced, but retaining the most important API contract is not yet
solved. This confounds the async result with context loss; additional generic
prompt instructions alone are not a demonstrated solution. Contract-preserving
context selection should be improved before another promotion evaluation.

Two new locally unused p-map PRs, #69 and #77, were frozen before reading model
outputs. The earlier #40/#82 sample became development material. Before freezing,
p-limit #35 was screened out because it changes error-delivery semantics and
p-map #81 lacked an upstream regression-test patch. No selection was changed
based on these new model outputs.

All four fresh requests completed. The source audit credits **2/2 target bugs**
and labels **two control warnings unsupported** (comment precision 50%). The
targets concern promise-valued input and pending iterator reads exceeding the
concurrency bound. On both controls, the model mistakes a counter retained after
a terminal rejection for a deadlock. Source inspection shows the iterator ends
or propagates the error; no continued-processing contract or observable deadlock
is established. Removing the await or moving the counter after it reintroduces
the respective regression. Correct source coordinates did not prevent wrong
semantics or unsafe remedies.

This is a two-PR convenience sample from one library. Public code may have
appeared in training; reversed fixes are not original bug-introducing PRs, and
forward controls are not globally clean code. No deployed GitHub/queue throughput,
competitor superiority or general production accuracy is measured.

## Audit, reproducibility and remaining work

Every returned finding has an explicit source/contract decision and finding/input
hashes. This is a Codex source audit, not blinded independent human validation.
A four-case packet with full before/after source, public API declarations and
license notices is prepared at
`.benchmark-runs/independent-quality-followup-v2-review-20261019/review.md`.
Its private mapping and raw public-fixture protocol diagnostics remain ignored.
The owner's independent review remains pending.

Saved reports and the failure-aware matched-success comparison can be recomputed
offline. Original baseline predictions and first-attempt failures remain intact.
Timing excludes parent-process quota pacing. Historical partial cost estimates
are retained; candidate total costs are unknown, including the rate-limited
attempt with no usage receipt. No failed request is replayed to replace it.

The remaining work is to finish the 56 unattempted domain cases when provider
capacity permits, address terminal-error/input-domain reasoning with further
evidence rather than keyword suppression, and verify suggested remedies before
any promotion claim. The fresh cases here are now development material.

Final offline checks passed: **2,077 backend tests**, with 79 database checks
skipped; **159 benchmark checks**; and the backend build. Report reproduction,
input fingerprints, unchanged original baseline predictions, partial-run
coverage and failure-aware comparisons are covered. The fresh human-review
packet matches the published run. The original Groq quota question remains open;
a different provider would require its own separately labeled evaluation.

## Context-selection follow-up — 2026-10-22

Related JS/TS files now use declaration and identifier relevance when they cannot
fit whole, preserving attached documentation and original source coordinates.
Space is shared across files; oversized sections use bounded windows, with
explicit omission markers and complete-line fallback. Citation validation uses
the same selection as the provider request. See [selection behavior and
limits](context-discovery.md#selecting-sections-within-related-files).

Offline regression checks on both frozen p-map #88 variants now retain the
`Mapper` declaration and the source-array-index contract inside the 16,000-byte
request allowance, together with the full diff and owner rules. This addresses
the specific missing-context problem identified above. No live model requests
were made for this change. The recorded missed bug and incorrect warning remain
historical results; improved semantic accuracy has not yet been established.

Validation: **2,536 backend tests passed**, with 84 database-dependent checks
skipped (`npm run test --workspace=apps/backend -- --maxWorkers=2`); all **159
offline benchmark checks** and the backend build passed. Two delivery tests
timed out in the initial unrestricted parallel run and passed with bounded
workers. The snapshot tests now cover intentional uncommitted lock changes while
still rejecting mismatched SDK locks, compiled tampering and path traversal.

## Targeted live follow-up - 2026-10-22

The [two-case live check](review-quality-context-selection-20261022.md) completed
with the same Groq-hosted model and 16,000-byte allowance. This time it detected
the known p-map #88 ordering bug and returned no finding on the correct variant.
The suggested capture-before-await fix matches the frozen safe operation order
and passed authored delayed-resolution, ordinary-input and empty-input controls.
Both requests succeeded without retries. This is a single development-pair check,
not general accuracy evidence; the current Groq adapter differs from the legacy
adapter used in the archived baseline. Historical results above remain intact.

## Completed domain follow-up - report finalized 2026-10-23

The [97-case follow-up](review-quality-domain-context-20261022.md) attempted the
entire frozen domain cohort once. It delivered 89 reviews, detected 44/50 known
bugs and returned six unsupported warnings on five correct controls. Eight
reviews failed; six of those were bug cases and remain in recall. On 87 cases
successful in both the cached baseline and current run, target detection was
43/44 versus 44/44, with six incorrect comments each. The recent partial
candidate comparison had more current noise (one versus three incorrect
comments on 32 matched successful cases). Citation reliability, supported-input
reasoning and provider token budgeting remain open; no general accuracy or
noise-reduction claim follows from this development set.
