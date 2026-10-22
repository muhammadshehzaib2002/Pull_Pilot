# Context-selection live check - 2026-10-22

Both previously inspected p-map #88 development examples passed this targeted
check. The reviewer detected the index-ordering regression and returned no
finding on its correct counterpart. The earlier run missed that regression and
incorrectly warned about the correct code. This is one request per variant,
not evidence of general production accuracy or a repeatable improvement.

| Check | Archived 2026-10-19 run | Context-selection candidate |
| --- | --- | --- |
| Successful requests | 2/2 | 2/2 |
| Known ordering bug detected | No | Yes, one finding |
| Unsupported warning on correct variant | One | None |
| Proposed fix for the known issue | Advice on correct code reinstated the bug | Captures the index before awaiting the value |

## Setup and preserved evidence

- Candidate commit: `553b3f55a8e8b87e34843007a28bfdf951676462`.
- Candidate implementation SHA-256: `8e2c3a396c9e07e22c1968bd8e7b5875e9ce3b6bd476b65a693fc9073351f8c4`.
- Run ID: `1ae53a56-b8fd-4ed2-a1da-07cc645e115e`.
- Frozen corpus: `benchmarks/corpora/quality-followup-async-20261019.json`.
  Both input hashes match the archived baseline exactly. Labels, case names,
  concrete triggers and provenance were withheld from model input.
- Service/response model: Groq / `openai/gpt-oss-120b`, matching the baseline.
  The current dedicated `GROQ` adapter replaces the archived `GROK` adapter
  pointed to Groq. This adapter difference is disclosed; the run is not an
  isolated experiment changing only context selection.
- Request allowance: 16,000 bytes; maximum output: 8,192 tokens; timeout:
  90 seconds; one repetition. Both completed on their first attempt, with a
  65-second pause between requests and no automatic retries.
- The runner dispatched the correct variant first and the buggy variant second.
  Dispatch order and date differ from the historical baseline. Requests are
  stateless. No prompts or implementation were tuned after inspecting outputs.

The plan was saved before dispatch in the ignored local file
`.benchmark-runs/context-selection-async-20261022-plan.json`. Original results,
usage, adjudication, reproducible scored reports and the matched-input comparison
are in `.benchmark-runs/context-selection-async-20261022/`. These are local
artifacts; historical committed predictions remain unchanged.

| Variant | Prompt bytes | Input/output tokens | Review-core time |
| --- | --- | --- | --- |
| Correct | 14,803 | 3,142 / 757 | 2.88 seconds |
| Buggy | 14,778 | 3,120 / 1,532 | 4.34 seconds |

Both prompts stayed below the allowance. Timing excludes the inter-request
pause. Monetary cost is unknown: no verified rate sheet was supplied and cache
token metadata was unavailable. Unknown cost is not zero.

## Finding and suggested fix

The finding points to `index.js:229`: evaluating
`mapper(await value, index++)` allows the second promised input to receive index
zero when it resolves before the first. The supplied `Mapper` declaration says
the index denotes the element's source-array position, so this is the labelled
regression, not an inferred requirement for consecutive successful callbacks.

The suggested fix captures `const currentIdx = index++;` before awaiting the
value, then passes that captured index to the mapper. This restores the operation
order in the frozen correct version. It was source-audited and checked with an
authored language-semantics control in `benchmarks/async-reasoning.test.cjs`:

- Out-of-order promise resolution still yields original positions zero and one.
- Ordinary immediate values preserve their positions.
- Empty input remains empty.
- Existing controls still reproduce the bad order, preserve rejected-input
  source slots and accept increment-after-await in a genuinely sequential loop.

All seven focused semantic checks and the backend build passed. The model's
text and upstream fixture source were not executed. The one returned finding
was labelled a true positive after this source/contract audit, with input and
finding hashes retained; keyword matches did not assign its verdict.

## Interpretation

The two previously failing outcomes now pass this narrow check, and the proposed
operation order is supported. These are known development examples from one
public PR and one stochastic run, using a differently dated cached baseline.
The audit is Codex-assisted, not blinded independent human validation. Public
source may have appeared in training. The result does not establish general
accuracy, prove that context selection alone caused the difference, or replace
the broader domain evaluation.

The [97-case domain follow-up](review-quality-domain-context-20261022.md) has
now completed: 89 successful reviews, eight failures, 44/50 known bugs detected
and six unsupported warnings. It does not establish a general noise reduction;
the report separates delivery failures from matched successful comparisons.
