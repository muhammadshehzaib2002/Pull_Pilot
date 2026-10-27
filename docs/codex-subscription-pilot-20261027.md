# Codex subscription investigation pilot

Run the existing 17 frozen multilingual pilot PRs once per variant (34 reviews).
This is a new cohort after the evidence-ID fix, separate from earlier AACR runs.

- Use the signed-in Codex CLI, `gpt-6.1-sol`, medium reasoning, with no provider
  keys, `.env.benchmark`, API billing fallback, credit purchases, resets or
  account changes. Check both plan windows before every inference and stop at
  80% used, leaving an allowance buffer. Unknown allowance stops dispatch.
- Baseline uses the existing fixed-context production prompt. Investigation
  uses production discovery, grouping, read-only tools and the bounded loop.
  Native Codex tools are disabled. The benchmark transports explicit tool requests
  as structured JSON; it executes only PullPilot's three allowed snapshot tools.
- Both variants use the same model and source pins. Investigation reconstructs
  its transcript in fresh Codex sessions; this is a subscription transport
  experiment, not an evaluation of a hosted provider's native tool protocol.
- No source execution, model-selected network reads or benchmark-answer access.
  No automatic replay of failed, timed-out or interrupted requests. Private
  receipts are checkpointed before and after each session; successful reviews
  are retained. Source/prompt hashes and numeric usage are recorded, not raw CLI
  diagnostics or credentials. Dollar costs remain unknown, never fabricated as
  zero from subscription tokens.
- Use the frozen pilot lock and existing object store. Record every attempted,
  failed, partial and unattempted trial. Findings are candidates until adjudicated.
  Independent precision/recall stay unavailable without the existing two-reviewer
  ground-truth and finding-verdict gates. The 17 PRs span 10 languages and are
  not a representative full product benchmark or a completed 1,000-PR holdout.

```powershell
node benchmarks/pr-scale/codex-plan.cjs --lock benchmarks/pr-scale/pilot-lock.v1.json --store .benchmark-datasets/pr-scale --out .benchmark-runs/pr-scale-codex-plan-20261027-v1 --model gpt-6.1-sol --max-cases 17 --max-sessions 200 --codex <absolute-codex.exe>
```

Generate the report and pending blinded adjudication packet with the existing
`benchmarks/pr-scale/report.cjs` after the run. This local run does not publish
source, create upstream comments or deploy product changes.

## Completed run

The run finished all 34 planned reviews over 17 PRs in 13.2 minutes, using 75
confirmed Codex sessions and 75 controlled tool calls. Baseline: 17 complete,
one candidate finding. Investigation: six complete, 11 partial, two candidate
findings. Neither mode had a failed or unconfirmed review. No citation-validation
failures occurred; three returned finding instances passed evidence validation.

Both modes reported the same Kotlin type-inference concern. Investigation also
reported a Ruby routing compatibility concern. Findings remain unadjudicated;
the Ruby change intentionally rejects some invalid UTF-8 inputs, so its intended
compatibility contract needs review. Precision and recall remain unavailable.

Median review-core time was 10.0 seconds baseline and 21.7 seconds investigation;
p95 was 45.7 and 134.2 seconds. These include local orchestration and allowance
checks, exclude deployed queues/delivery, and do not isolate tools from discovery
or grouping changes. Source, search, output and turn limits caused partial
investigation. Improve usable snapshot coverage and targeted reads before drawing
a detection-quality conclusion from this bounded pilot.

Both plan windows remained below the stopping threshold; exact numeric allowance
snapshots stay private. API fallback stayed disabled. No credit purchases/enabling,
resets or account changes were performed. Numeric usage was 1,762,243 input and 10,317
output tokens; subscription counts are not an API invoice or a zero-cost claim.

Detailed reports, pending blinded labels and private numeric session receipts:
`.benchmark-runs/pr-scale-codex-plan-20261027-v1/`. Source and prompts were not
published. The adapter and runner regression suite passed 60 checks, and its
overlapping six-test adapter suite additionally verified native cancellation.
