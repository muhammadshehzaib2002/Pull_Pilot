# PullPilot / Alibaba comparison

Use the existing frozen corpus and adjudication system. The first panel contains
eight authored development changes: SQL interpolation, order receipt prices,
duplicate stock restoration and a missing await in a test, each with its paired
fix. These cases have local executable proofs. This panel is not a holdout or a
representative production sample.

## Execution

- Pin Alibaba Open Code Review 1.13.3 and verify the Windows AMD64 release SHA-256
  (`09bf6d1b8a24859fcc88f7bab1576a290a074f147655b860be4e766b568c3809`).
  The executable reports build commit `375f64c`.
- Prepare one fresh local Git repository per blinded case from its exact frozen
  before/after source and related files. Keep targets, provenance, mappings and
  other cases outside the repository. Do not execute fixture code or publish PRs.
- Use the same configured Gemini model on both sides: `gemini-2.5-flash`.
  PullPilot uses the production group planner, frozen context and offline probes;
  Alibaba uses its own rules, tools and filtering, with low effort and one
  concurrent subtask. Record these differences rather than claiming identical
  prompts. Isolate user configuration and pass only the selected key in memory.
- Persist a receipt before each invocation. Stop the batch after the first pair
  with a failure; retain all planned and unattempted cases. Never automatically
  replay a paid attempt. Explicit saved-native reuse requires matching corpus,
  input hashes, model, provider and implementation.
- Require Alibaba's coverage manifest, expected changed-file paths and reported
  model identity before accepting a successful review. Preserve every vendor
  comment, including duplicates, optional advice and findings from partial runs.
- Audit every returned finding against source/contract, then fill adjudication
  labels with the concrete trigger and rationale. Keep uncertain findings pending.
  Codex-assisted auditing is not independent human validation.
- Produce JSON and Markdown comparisons with failures, missing targets, false
  warnings, duplicates, latency and token usage. Do not compare timing scopes as
  if they were identical, or invent currency costs without verified rates/cache
  metadata. Commit only selected sanitized evidence.

## Preserved setup attempts (2026-10-22)

The initial local attempt completed PullPilot's first SQL case, but OCR rejected
the isolated config before dispatch because the named built-in provider also
needs an explicit `providers.gemini` entry. The corrected setup then stopped
before any OCR API call: its first-group estimate was 21,956 tokens against the
pilot's 20,000-token budget. The JSON manifest reports zero input/output tokens,
zero tool calls and a budget failure before dispatch. Both original runs and
receipts remain under the ignored `.benchmark-runs/` directory.

Before the first actual OCR prediction, amend its per-case aggregate token budget
to 60,000. Keep the same model, corpus, prompts/rules, low effort, filtering and
120-second process limit. Reuse the already saved PullPilot first-case answer;
never replace it with a more favorable new prediction. Retain the setup failures
separately from the comparison after configuration was corrected. They describe
adapter setup failures, not demonstrated review accuracy differences.

## Rate-limit continuation

The corrected run completed the first three cases for both tools. PullPilot's
fourth case received `ai-rate-limited`; OCR completed that same fourth case.
Before dispatching any remaining case, record a continuation with a 65-second
pause before each newly attempted case. Reuse all four recorded rows from each
tool, including the native rate-limit failure, and continue only with the four
unattempted cases. Do not replay the failed control or replace successful answers.
The model, input hashes, rules, effort, filter settings, timeout and 60,000-token
budget remain unchanged. Stop again on the first newly attempted pair that fails.

## Primary references

- [Official release](https://github.com/alibaba/open-code-review/releases/tag/v1.13.3)
- [CLI reference at the pinned tag](https://github.com/alibaba/open-code-review/blob/v1.13.3/pages/src/content/docs/en/cli-reference.md)
- [Provider configuration](https://github.com/alibaba/open-code-review/blob/v1.13.3/pages/src/content/docs/en/configuration.md)
- [Actual build's JSON and manifest output](https://github.com/alibaba/open-code-review/blob/375f64c/cmd/opencodereview/output.go)

## Results

The [audited pilot](../benchmarks/results/alibaba-pilot-20261022/README.md) attempted
six paired cases. Both tools found all three attempted labelled bugs and both
emitted one duplicate SQL finding. OCR also returned one non-defect praise
comment on the SQL fix; it is counted as non-bug feedback rather than a false
vulnerability claim. Neither tool made an unsupported defect claim in the
completed cases. This small set does not establish production accuracy.

PullPilot completed four of six attempts, with a rate-limit error on the receipt
control and an unavailable-provider error on the restock control. OCR completed
five of six attempts; its restock control failed after the provider returned HTTP
429 on all six of its SDK attempts. The session diagnostic names Gemini's
`GenerateRequestsPerDayPerProjectPerModel` quota. Stop further dispatch; waiting
another minute does not replenish a daily request allowance. The two test-case
variants remain unattempted, and failed controls receive no noise-reduction credit.

The final native/vendor token subtotals come from different numbers of successful
reviews; the report also separates the four shared successful cases. Missing
usage and cache fields keep currency costs unknown. Timing scopes differ. All
original setup, configured and continuation attempts remain local. Curated
snapshots retain unchanged predictions/statuses, source receipts and manual
adjudication rationales. The source audit is Codex-assisted, with independent
human review pending.

Validation: all **171 benchmark tests passed**, including published-result
re-scoring, exact-input checks, preserved failures, isolated credentials, subprocess
deadlines and saved-answer reuse. JavaScript syntax checks and `git diff --check`
passed. No production application or database deployment is part of this task.
