# Review-quality benchmark

For every recorded result on one page, see [benchmark results](../docs/benchmark-results.md).

The [2026-11-02 AACR re-check](evaluations/aacr-recheck-20261102/README.md) ran today's
reviewer on the same 106 Alibaba PRs. On the 52 both runs completed, location
matching found 30 of 193 real defects, up from 17, and 6 of 21 security
references, up from 2. It was [finished on 2026-11-03](evaluations/aacr-recheck-completion-20261103/README.md):
103 of 106 completed, 72 of 441 real defects and 12 of 34 security references
located; on the 84 PRs shared with 28 October, 53 of 338 vs 36. No AI judging yet.

The [missing-code follow-up](evaluations/paired-context-followup-20261031/README.md)
ran on 2026-11-02. It adds connecting source to four existing bug/fix pairs. The
unchanged reviewer confirmed 8 of 10 expected targets, up from 6, with no
warnings on the 10 fixed controls. One more target was verified but lost to
whole-review evidence validation, which is fixed in `c27b9aa`. The proxy-redirect
credential consequence is still not reported. The original baseline scores are
kept unchanged.

The [2026-10-31 paired baseline](evaluations/fresh-pr-pairs-20261031/README.md)
completed ten reverse-fix bug reconstructions and ten fixed controls from newly
selected public merged fixes. Eight buggy changes had confirmed supported
findings; two had only possible findings. Strict target matching, related valid
findings and input-excerpt limitations are reported separately. None of the ten
fixed controls produced findings. This run kept the reviewer unchanged and is
not a production accuracy estimate or original-introducing-PR dataset.

For the latest status of previously missed cases, read
[current-status.json](current-status.json). The 2026-10-31 targeted retest
reported and verified both the Cline nonce-reuse and WaveTerm token-logging
occurrences. Historical misses should be read alongside that newer evidence.

To evaluate PullPilot on Alibaba's external dataset, see
[AACR-Bench integration](aacr/README.md). The pinned upstream evaluation file has
196 PR records; this integration is separate from our custom 1,000-PR dataset.

For the new original-direction multilingual PR collector and paired
baseline/investigation runner, see [the 1,000-PR evaluation project](pr-scale/README.md).
Its initial portable pilot contains 17 unadjudicated PRs, with no live AI quality
results. It is separate from the authored/reversed-fix corpora described below.

This benchmark measures the **review core** using frozen public/authored inputs.
It does not measure deployed queue capacity or prove that PullPilot outperforms a
competitor. The checked-in baseline runs **offline scanners only**, not an AI model.

The [2026-10-18 source audit](../docs/review-quality-evaluation-20261018.md)
recovers all 97 planned live domain cases: 49/50 target bugs, seven unsupported
warnings, and two additional valid findings. It also adds a separately frozen
public-PR holdout and a blinded packet for the owner's independent review.
The owner review is pending; these are not independently validated production
accuracy figures.

The [expanded domain baseline](results/scanner-baseline-v2/findings.md) records
576 completed scanner attempts and the separate domain commits. The original
92-case baseline remains available under `results/scanner-baseline-v1`.

The [first live Gemini payment run](results/payments-gemini-20261017/findings.md)
completed 18 of 20 reviews, detected all eight known bugs in completed buggy
cases, and preserved provider errors and unsupported warnings for inspection.

The [evidence-policy follow-up](results/precision-evidence-v1-20261017/findings.md)
records the shared review-policy change and a limited live check: one previously
noisy clean case went from two unsupported warnings plus one cleanup note to no
comments. The paired bug request hit a rate limit; preserved recall and overall
precision improvements still require a completed live evaluation.

The [Claude Code payments run](results/claude-code-payments-20261027/README.md)
completed all 20 payment cases after the evidence-ID change, detecting 10/10
bugs with no comments on correct controls. It uses a different model from the
earlier Groq run, so it is not a controlled comparison.

`corpora/multi-defect-20261027.json` is a six-case authored panel in which each
buggy change has two independent defects (twin validation, status/threshold,
login state/credential logging), with corrected controls. Run it with
`--corpus benchmarks/corpora/multi-defect-20261027.json`. It is a development
check for stopping after the first defect, not a holdout.

The [expanded ten-input Codex comparison](evaluations/additional-review-20261028/README.md)
completed both variants. Both detected 10/10 labelled targets with no false
comments on five controls; the additional pass added no candidates and remains
off by default. Occurrence-preserving deduplication has separate offline regressions.

## Dataset

`corpus.json` (domain-v2) contains **192 distinct changes / 96 labelled bugs**:

- 40 authored bug introductions and 40 paired fixes. All 40 mutations have an
  executable reproduction in `reproduction.test.cjs`; the safe and buggy versions
  are checked against the same trigger with in-memory stubs.
- 50 domain-specific bug introductions and 50 paired fixes: **10 each for
  payments, orders, products, database operations, and faulty test cases**.
  Every domain bug has an executable proof in `domains/`. Database proofs run
  real SQL against disposable in-memory SQLite databases; other groups use
  explicit local gateway/service test doubles. See [domain scenarios](domains/README.md).
- 6 public merged bug-fix PRs from Axios/body-parser, each converted into a source
  fix control and a reverse-fix regression. These are **selected source-file
  reconstructions, not original bug-introducing PRs**. Original regression tests,
  changelogs and unrelated implementation changes are excluded.

Historical snapshots retain PR URLs, base/head SHAs, file hashes and the original
MIT license notices in `real-pr-snapshots.json`. They are inspected as text and
never executed. The authored fixtures cover security, tenant authorization,
numeric/boundary bugs, async handling, transactions/races, leaks and cross-file
contracts. This convenience sample is small, mainly JavaScript, deliberately
balanced, and not representative of real defect prevalence. Public fixes may be
present in model training. A fixed control has no labelled target regression;
it is not a guarantee that the entire upstream file is bug-free.

The reviewer receives only the diff, frozen related files and a documented
behavioral contract. Bug labels, concrete triggers, candidate keywords, case IDs,
PR titles and provenance are withheld. Both variants have the same contract and
background context. Historical context is a bounded selection, not a full clone.

## Run

From the repository root:

```powershell
npm run build --workspace=apps/backend
npm run benchmark:test
npm run benchmark -- --mode scanners --out .benchmark-runs/scanners
```

This runs the actual production diff filter, security probes, anchor binding,
severity filtering, deduplication and risk engine. OSV and Semgrep are disabled
for reproducibility. Scanners run in their normal bounded worker threads.
General logic bugs are expected to need the AI reviewer. The following are
outside this benchmark: GitHub fetching/delivery, queue waiting, automatic
context discovery, stored repository rules, test-gap/draft calls and behavioral
execution. Do not report this as a full deployed review benchmark.

For a **paid live run**, set a key in the ignored `.env.benchmark` file (never
commit it or paste it into results):

```dotenv
GEMINI_API_KEY=your-real-key
GEMINI_MODEL=gemini-2.5-flash
```

Supported key names: `OPENAI_API_KEY`, `GEMINI_API_KEY` (or `GOOGLE_API_KEY`),
`ANTHROPIC_API_KEY`, `GROK_API_KEY` (or `XAI_API_KEY`), `GROQ_API_KEY`. Claude/Grok/Groq accept the same
model environment settings as the app. OpenAI uses the app's configured-in-code
`gpt-4o`. The runner loads only `.env.benchmark`, not production credential files
or database vaults. Every case has a fresh request and no shared chat history.

`--provider CLAUDE_CODE` uses the signed-in Claude Code CLI instead of an API key
(`CLAUDE_CODE_MODEL`, default `claude-sonnet-5-5`). The CLI runs without tools,
hooks or MCP servers; answers still pass production evidence validation.

```powershell
# Smoke run first: at most four paid requests, no automatic retries.
npm run benchmark -- --mode live --provider GEMINI --limit 4 --out .benchmark-runs/gemini-smoke

# Full corpus, repeated three times: 576 paid requests.
npm run benchmark -- --mode live --provider GEMINI --repetitions 3 --out .benchmark-runs/gemini-full
```

`--family seeded|domain|historical-pr`, `--domain payments|orders|products|database|test-cases`,
`--case <id>`, `--limit N`, `--seed <text>` and
`--timeout-ms N` select scope/order. Default timeout: 90 seconds per model call.
The runner checkpoints every attempt and refuses to overwrite an existing run.
Use `--max-failures 1` to stop a batch after its first failed/degraded attempt.
The failed attempt and complete planned case list are retained; unattempted cases
are not counted as completed reviews. Without this option all selected cases run.

For Groq use `--provider GROQ`, `GROQ_API_KEY`, `GROQ_MODEL` and
`GROQ_BASE_URL=https://api.groq.com/openai/v1`. Set `GROQ_MAX_PROMPT_BYTES` for a
Groq-specific budget. `GROK` is reserved for xAI; cross-company endpoints are
rejected before creating a client. Earlier snapshots/results may identify Groq
as service `GROQ` with adapter `GROK`; those historical artifacts and the legacy
identity reader are retained for reproducing those exact versions.

Checkpoints use atomic replacement with bounded retries for transient Windows
file locks, preserving the previous completed checkpoint if saving fails.
Failed cases remain in recall's denominator, are counted separately, and are
never called successful clean reviews. A failed/unavailable scanner is disclosed.
An API failure may still have been billed; unknown cost is not zero.

Select one domain to review its ten bugs and ten fixed controls independently:

```powershell
npm run benchmark -- --mode scanners --domain payments --out .benchmark-runs/payments
npm run benchmark:test:domains
```

Reports include separate per-domain and per-category metrics. All 90 authored
targets (40 original plus 50 domain targets) have executable failure/fix proofs.
SQLite proofs require Node 22.13+ or a newer supported runtime with `node:sqlite`.
The domain proof suite is distinct from running the reviewer: a passing proof
establishes the fixture's regression, not that PullPilot detected it.

## Cost

Production provider adapters expose an optional usage observer containing only
model IDs and provider-reported token counts. Default app behavior is unchanged.
Usage is captured before response validation, including truncated paid outputs.
Observer errors never trigger another paid request.

Use `--rates path/to/rates.json` to estimate cost. `pricing.example.json` is an
intentionally empty template. Supply exact response model IDs, verified official
pricing provenance/date, and USD rates per million tokens:

```json
{
  "source": "https://official-provider.example/pricing",
  "asOf": "YYYY-MM-DD",
  "models": {
    "GEMINI:exact-response-model-id": {
      "inputPerMillion": 0,
      "outputPerMillion": 0,
      "cachedInputPerMillion": 0
    }
  }
}
```

The zeros above illustrate the schema; replace them with verified rates. No
rates are shipped as current prices. Missing model rates, missing usage/cache
metadata, or Claude cache creation leave cost **unavailable** rather than
inventing a price. Gemini output includes total-minus-input tokens so reasoning
is not silently omitted. Subscription discounts, provider free quotas, taxes,
tool charges and hosting are not inferred. Estimates are not invoices.

## Adjudicate before interpreting accuracy

Each run writes `run.json`, `labels.json`, `report.json`, and `report.md`.
Run experiments under the ignored `.benchmark-runs/` directory. Keep per-request
raw evidence, quota diagnostics, session journals, and resume plans locally or
as CI artifacts. New files beneath `results/` are also ignored by default so
ongoing experiments do not clutter Source Control. Existing committed snapshots
remain tracked. Ignoring a path does not untrack an already committed file;
use `git rm --cached` to keep its local copy while removing it from the repository.

Publish selected, sanitized snapshots under `results/`: summaries, reports,
adjudication labels, pricing provenance, and aggregate `run.json` records needed
to rescore the results. To publish a new snapshot, inspect its contents and use
`git add -f -- <specific-reviewed-file>` for each selected file. Avoid force-adding
an entire results directory. Scanner baseline runs are required reproducibility
fixtures; keep them tracked. Do not discard failed attempts from a published
aggregate. Configuration-probe and recovery logs remain local; describe their
outcomes and retain original failures in the curated report.

For every finding, inspect the trigger and the code in `corpus.json`. Edit
`labels.json`, set `reviewer` and a concrete `rationale`, then choose:

| Verdict | Meaning |
| --- | --- |
| `tp` | Correctly identifies a labelled bug; set its case-local `bugId`. |
| `fp` | Incorrect or unsupported bug claim. |
| `duplicate` | Repeats an already confirmed bug; set the same `bugId`. |
| `additional-tp` | Valid new defect outside labelled ground truth; confirm before counting. |
| `non-bug` | Valid optional style, testing or hardening advice; not a defect claim. |
| `pending` | Not decided. |

Candidate keywords are navigation aids **only**. They never assign true or
false positives. A finding must explain the same failure mechanism; mentioning
"null" or the right filename alone is insufficient. Do not automatically label
all comments on a fixed upstream file false: there may be another real defect.
For publishable claims, use independent reviewers, blind the tool identity, and
resolve disagreements. The checked-in scanner labels are **Codex-assisted**,
not independent human adjudication.

```powershell
npm run benchmark -- --mode score --run .benchmark-runs/gemini-full/run.json --labels .benchmark-runs/gemini-full/labels.json
```

Recall counts unique known bugs per case/repetition. Precision counts confirmed
defect comments; optional advice and duplicates are reported separately. A second
precision measure treats duplicates as noise. Clean-control false-comment rate,
failures, median/p95 time, unknown costs and per-family/category/repetition
metrics are separate. Pending adjudication withholds final recall/precision;
no predictions means precision is unavailable. Repetitions are not independent
new bugs. No significance or production-accuracy claim is implied.

## Alibaba Open Code Review comparison

The Windows AMD64 pilot runner uses a checksum-pinned official OCR 1.13.3 binary,
isolated local Git repositories, the existing frozen corpus and existing scoring.
Its plan is in [alibaba-comparison-plan.md](../docs/alibaba-comparison-plan.md).
The default panel contains four authored bugs and their four paired fixes. It is
a development pilot, not an independent holdout or production accuracy estimate.

Place the official `opencodereview-windows-amd64.exe` release asset at
`.benchmark-runs/alibaba-tools/ocr-v1.13.3.exe` or pass `--ocr-exe <absolute-path>`.
The runner checks its release digest and version before doing paid work. It does
not install globally or use your normal OCR settings. See the
[official release](https://github.com/alibaba/open-code-review/releases/tag/v1.13.3)
for assets and checksums.

```powershell
# No AI calls: construct and inspect the isolated frozen before/after repositories.
npm run benchmark:alibaba -- --mode prepare --out .benchmark-runs/alibaba-prepared

# Paid: use the existing GEMINI_API_KEY and optional GEMINI_MODEL in .env.benchmark.
# Build the backend first. Keep output fresh; original attempts are never overwritten.
npm run build --workspace=apps/backend
npm run benchmark:alibaba -- --mode run --out .benchmark-runs/alibaba-pilot

# Source-audit both tools' labels.json, then regenerate scores and the comparison.
npm run benchmark:alibaba -- --mode report --out .benchmark-runs/alibaba-pilot
```

`--provider GROK` uses an actual xAI key, `GROK_MODEL`, and OCR's `xai` provider.
Groq-style keys are rejected rather than silently sent to xAI. Do not put keys on
the command line. `--cases <file>` accepts 1–20 unique IDs from the chosen
`--corpus <file>`. The default total process deadline is 120 seconds per reviewer
per case; `--timeout-ms` accepts 1,000–300,000 milliseconds. OCR also has a
two-minute subtask deadline and a 60,000-token aggregate budget. Its budget is a
pre-round check, not a hard per-request token or currency limit; its own SDK retry
policy remains active. The runner stops after the first pair containing a failure.

Every vendor comment is retained, including duplicates and optional advice.
Successful exit alone is insufficient: the expected changed paths must be
completed in OCR's versioned coverage manifest and its model/provider must match.
Missing/partial manifests, budget stops and provider failures remain failures.
No customer repository, upstream PR, database or user shell configuration is used.
The selected key is passed in the child environment and is not saved to profiles.

`plan.private.json` preserves input hashes, tree hashes, settings and the complete
selection. Invocation receipts are written before dispatch. A process interrupted
after dispatch has an uncertain outcome and must be investigated before any new
run. `--reuse-native <run.json>` explicitly reuses matching native results,
including failures, without another paid native call; model, provider, corpus,
implementation and input hashes must match. It does not resume/replay OCR calls.
Original setup failures and corrected runs stay separate.

An explicitly planned continuation may also pass `--reuse-vendor <run.json>`.
This preserves all saved vendor rows, including failures, only when the adjacent
`plan.private.json` confirms the same binary, model, inputs and review settings.
Add `--delay-ms 65000` to pace newly attempted cases. Fully reused pairs do not
make API calls, and a saved failed request remains failed rather than being retried.
Record any continuation/pacing decision before dispatching new cases.

Outputs include native/vendor run and label files, original vendor JSON, local
logs, `comparison.json` and `comparison.md`. Accuracy is withheld while findings
await adjudication; shared successful cases are reported separately. The native
benchmark uses `--strategy grouped` to exercise production grouping without the
database worker. Historical benchmark commands retain their default single-call
strategy. Both sides get identical source trees and behavioral contracts;
model prompts, retrieval, built-in rules, effort, retry policy and output caps
differ. Timing scopes are disclosed, not treated as interchangeable. Currency
cost remains unknown without verified pricing and complete usage/cache metadata.

## CodeRabbit comparison

No authenticated CodeRabbit runner is configured in this workspace. The benchmark
does not install an account, publish vulnerable examples, or create upstream PRs.
Use a separate repository you own with an authorized CodeRabbit installation, or
an authenticated CLI, and export the exact same blinded inputs:

```powershell
npm run benchmark -- --mode export --out .benchmark-runs/coderabbit-inputs
```

Keep `mapping.private.json` private and outside the reviewed repository. For each
blind case, create an isolated repository using its `before` tree, commit it,
then apply its `after` tree as the change. Each tree includes the same contract
and related files. Keep third-party license notices. Review the implementation
change only; do not include sibling cases, answers, reports or fixture names.
If the vendor cannot consume identical context/configuration, disclose that
difference. A reconstructed regression PR is not an actual historical PR event.
Record vendor version, plan, configuration, timing boundaries and result URL.

Normalize actual findings into the external schema below; do not run PullPilot's
deduper on competitor output or discard inconvenient comments. Map blind IDs
locally, outside reviewer context. Include every requested case/repetition,
including failures. Use null when cost is unknown.

```json
{
  "corpusSha256": "from mapping.private.json",
  "reviewer": "CodeRabbit / version / plan",
  "timingScope": "end-to-end",
  "scope": "Describe vendor configuration, supplied context, timing and any differences",
  "results": [{
    "caseId": "mapped private case ID",
    "repetition": 1,
    "inputSha256": "from mapping.private.json",
    "status": "ok",
    "durationMs": 1234,
    "costUsd": null,
    "evidenceUrl": "https://your-result-url",
    "findings": [{
      "filePath": "src/change.js",
      "lineNumber": 2,
      "agentType": "BUG",
      "priority": "HIGH",
      "issue": "Exact vendor issue text",
      "suggestion": "Exact vendor remediation text"
    }]
  }]
}
```

```powershell
npm run benchmark -- --mode import --input .benchmark-runs/coderabbit-results.json --out .benchmark-runs/coderabbit
# Adjudicate and score both runs, then compare identical case/repetition hashes:
npm run benchmark -- --mode compare --left .benchmark-runs/gemini-full --right .benchmark-runs/coderabbit --out .benchmark-runs/comparison
```

Different timing scopes are marked noncomparable. CodeRabbit subscription costs
are not equated with marginal model API costs. Absent vendor results provide no
evidence of a competitive advantage.

## Sequential quality comparison (2026-10-19)

The [renewed follow-up report](../docs/review-quality-followup-v2-20261019.md)
preserves the request-budget/reasoning fixes, the interrupted citation cohort,
and a new frozen evaluation. The latest domain attempt stopped at HTTP 429 after
41/97 cases; its paired comparison covers only those 41 inputs and reports the
37 shared successful reviews separately. The 56 unattempted cases are not clean
results. Fresh PR and known-async results remain separate, including failures
and unsupported warnings. Human validation remains pending.

The implementation plan is in
[`docs/review-quality-improvement-plan.md`](../docs/review-quality-improvement-plan.md).
See the [comparison and limitations](../docs/review-quality-comparison-20261019.md)
for the audited results and remaining work.
The 16-case development panel is frozen in
`corpora/quality-development-20261019.json`; its baseline reuses the original
saved attempts with their dates and source receipts. It deliberately selects
known weaknesses and is not a rerun of the complete 97-case domain evaluation.
The separate two-PR confirmation set, its source snapshots, input hashes and
pre-output selection amendment are in `holdouts/quality-confirmation-20261019/`.
Do not tune prompts after inspecting confirmation predictions.

Paid runs can be paced with `--delay-ms 65000`. A `--cases path/to/ids.json`
file selects a JSON array of unique case IDs, allowing unattempted cases to
continue without replaying earlier failures. Keep every original run and use
`evaluation.cjs recover` with the original plan; a failure is not a clean result.
Neither option automatically retries requests. Provider limits may require
stopping; record unattempted cases explicitly.

Recompute the failure-aware comparison without model calls:

```powershell
node benchmarks/quality-comparison.cjs benchmarks/corpora/quality-development-20261019.json benchmarks/results/quality-comparison-20261019/baseline-development benchmarks/results/quality-comparison-20261019/candidate-development .benchmark-runs/development-comparison.json
```

To evaluate committed backend code without changing the checkout:

```powershell
node benchmarks/backend-snapshot.cjs 46f3e7e .benchmark-runs/baseline-backend-46f3e7e
node benchmarks/run.cjs --mode live --provider GROK --snapshot .benchmark-runs/baseline-backend-46f3e7e --corpus benchmarks/holdouts/quality-confirmation-20261019/corpus.json --delay-ms 65000 --max-failures 1 --out .benchmark-runs/baseline-confirmation
```

This uses the installed TypeScript compiler and dependencies. The helper checks
the committed lock against the workspace lock and hashes compiled files; it
does not install dependencies or reproduce a production deployment build.
Reuse the established provider configuration privately. Normal benchmark tests
do not load credentials, call models, or execute downloaded upstream code.

## Update the corpus deliberately

`npm run benchmark:corpus` rebuilds diffs from local source snapshots using Git.
`npm run benchmark:fetch-prs` explicitly refreshes public snapshots over read-only
GitHub endpoints; normal runs require no GitHub credentials or network. Refreshes
are never automatic. Review changed pins, labels and licenses, then version the
corpus. Old labels/results are rejected against a different corpus hash.

The original 92-case dataset is frozen in `corpora/v1.json`. The earlier
`results/scanner-baseline-v1` remains unchanged and can be rescored explicitly:

```powershell
npm run benchmark -- --mode score --corpus benchmarks/corpora/v1.json --run benchmarks/results/scanner-baseline-v1/run.json --labels benchmarks/results/scanner-baseline-v1/labels.json
```

Do not compare the old 46-bug recall directly with the expanded 96-bug recall;
they use different inputs and denominators. The comparator rejects such runs.

### DeepSeek and local Ollama runs
Use --provider DEEPSEEK with DEEPSEEK_API_KEY and DEEPSEEK_MODEL, or --provider OLLAMA with OLLAMA_BASE_URL and OLLAMA_MODEL. Local Ollama needs no API key; OLLAMA_API_KEY is optional for a gateway. These use the same request/evidence limits and per-provider *_MAX_PROMPT_BYTES settings. Install/pull the Ollama model before requesting a run. No adapter or benchmark config can guarantee review quality for an arbitrary local model.
