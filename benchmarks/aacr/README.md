# PullPilot on AACR-Bench

This integration runs PullPilot's production review core on Alibaba's published
AACR-Bench commit pairs. It is separate from our custom 1,000-PR collection.

**Current status (2026-10-31):** the latest targeted retest detected both Cline
nonce reuse and WaveTerm credential logging with commit `c78059f` and
`gpt-6.1-sol`; the product verifier confirmed both. Read the
[case-status list](../current-status.json) and
[current-version results](../evaluations/current-version-two-case-20261031/README.md)
before using old misses to propose another fix. This result is scoped to that
two-case setup; historical full-cohort scores remain separate.

The [20-reference missed-defect audit](../../docs/missed-defect-audit-20261031.md)
separates supported occurrences, duplicates, non-actionable claims and missing
evidence using frozen source, with no model calls. Run `benchmark:aacr:audit-misses`
to reproduce it from the private source store. Category reports now disclose
reference file coverage and reject stale match credit on rejected findings;
historical predictions and raw reference denominators remain unchanged.

The [latest-fixes real-PR protocol](../../docs/real-pr-recall-evaluation-20261029.md)
defines a separate frozen eight-PR before/after development comparison, including
source-checked reference auditing, confirmed/possible finding separation,
failures, latency and subscription usage. Use `benchmark:aacr:recall` for its
plan/live/report modes and `benchmark:aacr:recall:replay` to revalidate saved
answers offline. It does not overwrite or pool the historical 86-PR cohort.

The [citation/control-path follow-up](../../docs/review-recall-improvement-20261029.md)
isolates the reproduced head/after source-label failure using unchanged saved
answers, then runs a separate capped four-PR development comparison. Use
`benchmark:aacr:recovery` for zero-inference recovery and `benchmark:aacr:followup`
for the fresh plan/live/report workflow. No previous predictions are rewritten.

**Latest restart instructions:** [HANDOFF.md](HANDOFF.md).

**Score by issue kind:** `npm run benchmark:aacr:categories -- --dataset <positive_samples.json>
--status claude-adjudication-status.v1.json --coverage codex-status.v2.json` reports
defects-only and human-written recall first. Most references are AI-written and 42% are
style advice; see [the recall analysis](../../docs/review-quality-recall-20261028.md). The expanded Codex
run has **86 completed reviews, 20 retained timed-out reviews,
0 prepared PRs pending, and 68 unadjudicated candidate findings**. The v7
continuation completed all 29 previously pending PRs without new failures. See the
[expanded report](codex-status.v2.md) and [full coverage](codex-status.v2.json).
Checkpoints and prepared source remain local and Git-ignored; a fresh clone
cannot resume from published summaries alone. Matching and accuracy scores are
still pending.

## Evaluate the reported findings using your Codex plan

The review run and its reference answers stay frozen. A separate evaluation
runner checks the 68 existing candidate findings in 49 PRs; it does not rerun
reviews or change their receipts. This includes candidates saved before some
reviews timed out, with their incomplete review status retained.

```powershell
npm.cmd run benchmark:aacr:adjudicate -- --mode plan --model gpt-6.1-sol --max-sessions 60 --run .benchmark-runs/aacr-codex-live-v7/codex-run.json --packet .benchmark-runs/aacr-codex-live-v7/codex-judge-packet.json --out .benchmark-runs/aacr-adjudication-plan-v1
```

To execute, use `--mode live` and a separate output folder such as
`.benchmark-runs/aacr-adjudication-live-v1`. If Codex isn't on PATH, pass
`--codex <absolute path to codex.exe>`. It uses saved ChatGPT sign-in, strips
provider API credentials, and checks the live plan allowance before each PR.
No `.env.benchmark` is loaded and there is no API fallback.

The judge receives bounded frozen diff/source and evaluation-only reference
comments. Each finding becomes `SUPPORTED`, `INCORRECT`, or `UNVERIFIABLE`.
Decisive judgments need exact citations that local validation checks against the
source actually supplied to the model. Reference matches must describe the same
root cause; valid additional findings can have no reference match. Duplicate
supported findings remain recorded separately from distinct supported issues.

The judge uses the same model as the reviewer and sees reference answers.
**These are provisional model judgments, not independent human verification or
official Alibaba scores.** Precision, recall and F1 remain null because missed
reference issues and reference deduplication are not exhaustively evaluated.
The dataset's original annotation warnings and limited review coverage still apply.

Each case is checkpointed before dispatch in `adjudication-run.json`. Repeating
the exact command skips attempted cases, including failed/uncertain ones. A saved
quota stop remains stopped; do not remove receipts or reset it to force retries.
Changing model, prompts, input hashes or evaluation implementation requires a new
cohort, and previous usage/results must be accounted for before any repeat work.

Public-format outputs are `adjudication-status.v1.json` and `.md` in the run
folder. They contain individual judgments, rationales, source citation hashes,
reference IDs and provenance, excluding raw reference answers, source excerpts,
model reasoning, prompts and quota snapshots. Review them before publishing.
The complete private judge checkpoint is required to reproduce the public report;
do not publish it. The upstream judge was inspected for context, but this adapter
does not claim to run Alibaba's evaluation pipeline unchanged.

## Use your Claude Code subscription (no .env.benchmark)

The separate Claude Code adapter uses your saved **Claude subscription login**.
It does not load `.env.benchmark`, use an Anthropic API key, or fall back to an API
provider. It runs the same frozen PR inputs through PullPilot's production
grouping, rules, prompts and evidence validation. Claude results remain separate
from Codex results and from hosted API runs. Claude cannot resume a Codex checkpoint.

Install the official Claude Code CLI (version **2.1.248 or newer**) and sign in:

```powershell
npm.cmd install -g @anthropic-ai/claude-code
claude.cmd auth login
```

Choose your Claude subscription account, rather than Console/API billing. If you
want usage restricted to your subscription allowance, **disable extra usage in
your Claude account before running**. The runner does not enable extra usage,
purchase credits, or switch providers. Your account's existing extra usage
settings still apply to Claude CLI calls.

From the project root, first validate the plan without any model calls:

```powershell
npm.cmd run benchmark:aacr:claude -- --mode plan --model sonnet --max-cases 2 --max-sessions 4 --out .benchmark-runs/aacr-claude-plan-v1
```

Then start a small live run using your Claude allowance:

```powershell
npm.cmd run benchmark:aacr:claude -- --mode live --model sonnet --max-cases 2 --max-sessions 4 --out .benchmark-runs/aacr-claude-live-v1
```

`sonnet` is a moving CLI alias. For repeatable comparisons, replace it with an
exact model ID available on your plan. The requested model, CLI version, prompt
hashes and actual model identifiers reported by the CLI are saved in private
receipts. There is no fallback model. On Windows the runner discovers a native
`claude.exe`, including the official npm installation; use `--claude <absolute
path to claude.exe>` for a custom install. It launches directly, without a shell.

Each selected PR can require several review groups. The cap counts **groups**,
not PRs; each group can use up to three Claude turns. The runner uses an isolated
temporary folder with no repository files or reference answers, disables tools
other than the structured-output formatter, and ignores user/project
customizations. Managed administrator policies still apply. A rejected or
invalid response does not count as a successful empty review.

Unlike Codex, this adapter has no verified public API for reading live remaining
Claude allowance. It rechecks subscription login before dispatch, stops on
CLI-reported limits, and records allowance as unknown. Check your Claude usage
page before a large batch. Timed-out/failed sessions are retained without
automatic replay. Token counts include cache reads and writes; no API dollar
charge or remaining allowance is inferred.

Expand the cohort while reusing completed Claude groups and preserving all
attempted sessions:

```powershell
npm.cmd run benchmark:aacr:claude -- --mode live --model sonnet --max-cases 10 --max-sessions 20 --continue-from .benchmark-runs/aacr-claude-live-v1/claude-run.json --out .benchmark-runs/aacr-claude-live-v2
```

Keep the same exact model, CLI, prompt contract, source and lockfile. Changing
them requires a new cohort. A fresh clone needs the prepared input store; follow
the import/preparation steps below, or restore the same private frozen objects.
No provider credentials are needed to review already prepared inputs. Initial
source preparation may need separate Git/GitHub authentication or public downloads.

Generate a shareable report without another model call:

```powershell
npm.cmd run benchmark:aacr:claude:report -- --run .benchmark-runs/aacr-claude-live-v1/claude-run.json --out .benchmark-runs/aacr-claude-public-v1
```

Only deliberately publish `claude-status.v1.json` and `claude-status.v1.md` after
reviewing them. Keep run folders, source stores, judge packets and credentials
private. Candidate findings remain **unadjudicated** until a separate evaluation;
there is no accuracy claim. This fixed-context adapter does not test the hosted
investigation tool loop.

Official references: [Claude CLI options](https://code.claude.com/docs/en/cli-reference),
[programmatic runs and structured output](https://code.claude.com/docs/en/headless).

## Use your Codex plan allowance

The [first saved Codex smoke report](codex-status.v1.md) completed four PRs in
ten metered sessions and recorded two unadjudicated candidate findings. The
fifth selected PR stayed pending at the local session cap; Codex did not report
quota exhaustion. [Full coverage and provenance](codex-status.v1.json) remain
separate from the hosted-provider evaluation.

The separate delegated baseline can use an existing **ChatGPT-signed-in Codex
CLI**, rather than an OpenAI Platform API key. It requires an explicit ChatGPT
login, sets `forced_login_method="chatgpt"` and the OpenAI provider, ignores
user/project routing configuration, and removes API keys and inherited provider
endpoint overrides from the child environment. It never loads `.env.benchmark`
and never falls back to Gemini, OpenAI API billing, or another provider.
Your account's normal Codex plan limits apply; this does not mean unlimited
reviews. The runner does not enable purchased credits or automatic top-ups,
and cannot infer remaining plan allowance or a dollar charge from token counts.

```powershell
codex.cmd login
npm.cmd run benchmark:aacr:codex -- --mode plan --model gpt-6.1-sol --max-cases 5 --max-sessions 10 --out .benchmark-runs/aacr-codex-plan-v1
npm.cmd run benchmark:aacr:codex -- --mode live --model gpt-6.1-sol --max-cases 5 --max-sessions 10 --out .benchmark-runs/aacr-codex-live-v1
```

Two optional settings bring the run closer to the current product and leave the
older behavior unchanged when omitted:

- `--verify-findings true` runs the production finding verifier after each
  group's review, as a second session. Confirmed findings and **worth a look**
  (possible) findings are both kept; possible ones carry `confidence: "POSSIBLE"`.
  A verified run cannot continue an unverified one, or the reverse.
- `--max-used-percent 70` stops before the next group once either Codex usage
  window reaches 70%, or when a window cannot be read. Continue later with
  `--continue-from` into a new folder; nothing is replayed.

Compare two runs without any model call with
`node benchmarks/aacr/location-score.cjs --old <published status> --new <codex-run.json> --dataset .benchmark-datasets/aacr/dataset.json --out <file>`.
It scores only PRs both runs completed and counts a finding as locating a reference
when it names the same file within the reference line range ±3. That is a proxy,
not a semantic match.

On Windows, the runner launches native `codex.exe` without a shell. Use
`--codex C:\path\to\codex.exe` if it is not on PATH. Use a model available to
your signed-in account. Starting each code group consumes a Codex session;
`--max-sessions` is an orchestration bound, not a promised number of remaining
plan messages. A failed or interrupted session is preserved and is not
automatically repeated. Quota errors stop the run without changing accounts.
Use a new output directory for a changed cohort or a deliberate fresh run;
that consumes new plan usage unless the preceding receipts are explicitly
reused with `--continue-from`.

To extend the original smoke to all 106 prepared PRs without replaying its ten
completed sessions:

```powershell
npm.cmd run benchmark:aacr:codex -- --mode live --model gpt-6.1-sol --max-cases 106 --max-sessions 198 --continue-from .benchmark-runs/aacr-codex-live-v1/codex-run.json --out .benchmark-runs/aacr-codex-live-v2
```

The session cap is **cumulative**, including inherited sessions. Continuation
validates the prior cohort hash, model, authentication, CLI version, production
implementation, lockfile, configuration, prompt/client contract and every frozen
input. Completed groups and findings are copied with their provenance. A local
session-budget stop can resume at the next group after validating rule receipts
and group order. Failed/unknown sessions are retained, never automatically
replayed. The audited first smoke has an explicit legacy recipe migration;
other unrecognized client/prompt changes are rejected. Different orchestration
cohorts remain ineligible for a controlled quality claim.

A known model response rejected by local evidence/JSON validation remains a
failed review and does not prevent later PRs from being attempted. Quota,
authentication, unexpected tool activity and other unconfirmed CLI failures
stop the run. No fallback is enabled. All unavailable, failed, skipped and
pending PRs remain in coverage.

The live runner now reads Codex's own plan-limit windows **before each new
review session**, using the local app-server's read-only
`account/rateLimits/read` method. It stops before inference when either window
is exhausted, even if other account credit options exist. It never purchases
credits, redeems a reset, changes accounts or changes billing settings. Numeric
limit snapshots stay in the private run checkpoint. A quota lookup can retry
three times; these retries do not start model reviews. Missing quota data stops
dispatch. A stop before dispatch can continue later without replaying a review.
Timed-out or otherwise uncertain model sessions remain failed/unconfirmed and
are not automatically repeated. A terminated three-minute timeout is retained
as a failed review and the runner can move to another PR after a fresh quota
check; it never replays that timed-out group. The full cohort remains partial
when any review failed, even if every planned PR was processed.

Publish the latest authoritative continuation without making any model calls:

```powershell
npm.cmd run benchmark:aacr:codex:report -- --run .benchmark-runs/aacr-codex-live-v7/codex-run.json --out benchmarks/aacr
```

The report refuses an active run and verifies frozen input/cohort hashes. It
publishes coverage, numeric usage, candidate findings and provenance in
`codex-status.v2.json`/`.md`. Personal quota snapshots, benchmark references,
raw prompts, model reasoning and credentials are excluded. Unconfirmed sessions
make whole-run token totals unknown; reported tokens remain separately visible.

This first version tests a **delegated fixed-context baseline**: production
filtering, grouping, rule packs, prompt construction, anchor/evidence validation
and deduplication, with a separate Codex agent producing the review. It does not
run the hosted investigation loop, deterministic security scanners, queue or
GitHub delivery. Default Codex agent instructions can also differ from an API
model session, so results are not pooled with hosted-model cohorts.

The child receives only a group's bounded prompt. Its temporary workspace
contains only the output schema. Shell execution, web search, apps, plugins,
hooks and additional agents are disabled; command permissions deny filesystem
access outside the workspace/minimal runtime and deny command network access.
No target repository code executes, no files are edited, and no reference
answers, `.env` files, Git credentials or benchmark stores are given to the
agent. Raw CLI streams and reasoning are not published or saved by the runner.
The CLI uses an ephemeral session. Structured usage and locally validated
findings are saved instead.

Outputs are separate: `codex-run.json`, `codex-summary.json`,
`codex-coverage.json` (all 196 PRs), and an evaluation-only
`codex-judge-packet.json` created after review. Model token usage is recorded
when the CLI reports it; missing usage stays unconfirmed. Precision, recall and
F1 remain unavailable until findings are independently matched to references.

Implementation chunks: (1) subscription-only adapter and mocked checks;
(2) five-PR live smoke and preserved coverage; (3) expand only after checking
the smoke results and remaining Codex allowance. A tool-enabled Codex workflow
would be evaluated separately from this baseline.

References: [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode),
[authentication controls](https://learn.chatgpt.com/docs/config-file/config-reference),
[permission profiles](https://learn.chatgpt.com/docs/permissions).

## Saved partial results

See [the live-run report](evaluation-status.v1.md),
[all 196 PRs and model coverage](evaluation-status.v1.json), and
[the 106 prepared input identities](prepared-lock.v1.json).
The remaining 90 source preparations failed or exceeded collection limits;
that is not proof those PRs are permanently unavailable upstream.
Source bodies and Git caches remain local and ignored. The prepared lock is a
provenance record, not an offline source distribution.

All AI runs are stopped. The initial Gemini run returned 26 metered responses
and then rate limited; Groq rejected its first request with HTTP 413. Nine candidate reports
were recorded across review modes and remain unadjudicated. Precision, recall
and F1 remain unavailable. Dollar amounts are approved stopping thresholds and
local reservations, not verified charges, money transfers or bank holds.

The account used is the provider account associated with the existing benchmark
API key. No bank/card details, billing balances or invoices were accessed.
Free-tier versus paid billing was not verified. The Groq key's process-local
alias did not change any `.env` file.

The replacement Gemini credential was tested separately with **Gemini 3.8
Flash**, after the user's explicit model approval. One baseline review completed
(8,821 input tokens and 18 output tokens, no findings). Two other calls returned
503 without usage metadata, including that PR's investigation. This is partial
workflow evidence, not a completed paired evaluation or a quality score.
See [the updated financial reservation](spend-reservation.v2.json): it carries
all prior providers and uncertain requests under the original $5 total.
Actual invoices remain unknown. No further calls are running.

### Continuing with a replacement Gemini credential

`benchmark:aacr:resume` accepts every authoritative prior `run.json` in a single
spending ledger. Include different providers too: a replacement key or model
does not reset the original approval. Do not include both a continuation and
its parent, since the continuation already carries the parent's paid receipts.
Missing preceding evidence and duplicate receipts stop the command.

The user subsequently moved the unused Groq allocation to Gemini, retaining
the **original $5 cumulative threshold**, and approved a separate Gemini 3.8
Flash cohort. The replacement key passed model metadata lookup for 2.5 Flash,
but generation and token counting returned 404: Google said that model was no
longer available to new users. Model listing alone is insufficient preflight.
The rejected generation is retained with unknown usage, never priced as zero.
Token counting for 3.8 Flash succeeded. No model scores are pooled.

Before generation, the continuation saves a full-model token-price reservation
for each earlier unconfirmed request slot, in addition to all observed usage.
These are deliberately conservative allowances, not provider charges. It skips
all PRs already attempted with the selected model, including partial/failed
reviews; it does not automatically replay them even if their source preparation
later changed. They remain visible in the combined status report.

For new Gemini calls, a benchmark-only SDK wrapper persists a full input-window
plus configured maximum-output reservation **before each individual call**.
It releases unused allowance only after receiving valid usage metadata.
Missing usage or a failed call retains the reservation and stops further calls.
Insufficient allowance stops before dispatch. This permits bounded multi-turn
investigation without reserving all five potential calls upfront. Prompts,
tools, output limits and production response validation are unchanged. No
retry, account rotation, billable server tool or cache write is introduced.
Local `request-spend-ledger.json` records metering/reservations without secrets,
prompts, source bodies or thought signatures. Financial continuity does not
make mixed cohorts eligible for a controlled accuracy comparison.

```powershell
npm.cmd run benchmark:aacr:resume -- --mode plan --model gemini-3.8-flash --rates benchmarks/aacr/gemini-38-pricing-20261025.json --runs .benchmark-runs/aacr-gemini-smoke-v2/run.json,.benchmark-runs/aacr-gemini-ready-v2/run.json,.benchmark-runs/aacr-groq-ready-v1/run.json,.benchmark-runs/aacr-gemini-resume-live-v1/run.json,.benchmark-runs/aacr-gemini38-live-v1/run.json,.benchmark-runs/aacr-gemini38-live-v2/run.json --max-usd 5 --out .benchmark-runs/aacr-gemini38-plan-v2
```

Use `--mode live` and a **new output directory** only within the approved
provider/model/budget. For later batches, append this batch's `run.json` to
`--runs` as well. Include it even if it failed or produced no usage metadata.
The benchmark reads the active Gemini credential directly from ignored
`.env.benchmark`; it never edits that file or selects commented credentials.
The new model's dated pricing is in `gemini-38-pricing-20261025.json`.
The general prior-run accountant reserves every uncertain group slot and can
therefore conservatively stop even when a more detailed SDK ledger shows fewer
actual calls. It must not silently reset the budget or treat a 503 as zero cost.

The report can be rebuilt locally, without any model calls:

```powershell
npm.cmd run benchmark:aacr:status -- --runs .benchmark-runs/aacr-gemini-smoke-v2/run.json,.benchmark-runs/aacr-gemini-ready-v2/run.json,.benchmark-runs/aacr-groq-ready-v1/run.json,.benchmark-runs/aacr-gemini-resume-live-v1/run.json,.benchmark-runs/aacr-gemini38-live-v1/run.json,.benchmark-runs/aacr-gemini38-live-v2/run.json --out benchmarks/aacr
```

## Exact dataset version

The upstream repository advertises 200 PRs. The pinned **evaluation input**
`dataset/positive_samples.json` at commit
`ee9d7fef70ef31acea2ff7ae316ce0a9575fe4df` actually contains **196 records,
50 repositories, 10 languages and 1,506 reference comments**. The importer checks
SHA-256 `02c8561f1c3994a26f427d479b2a3f6e6c8e6858161fbc903b45248fa2cb2097`
against upstream's published metadata. It never pads the file to 200 or silently
substitutes Hugging Face comment rows for PR records.

One reference has an invalid line range. The importer preserves it with an
annotation warning instead of inventing a replacement anchor or dropping its PR.
The paper's 1,505 curated issues, the repository's total comment rows, and this
versioned evaluation file are different counts; report the actual input version.

References:
- [Pinned input metadata](https://github.com/alibaba/aacr-bench/blob/ee9d7fef70ef31acea2ff7ae316ce0a9575fe4df/evaluation/benchmark/AACR-Bench/positive_samples.meta.json)
- [Official evaluation framework](https://github.com/alibaba/aacr-bench/blob/ee9d7fef70ef31acea2ff7ae316ce0a9575fe4df/evaluation/README.md)
- [Dataset license](https://github.com/alibaba/aacr-bench/blob/ee9d7fef70ef31acea2ff7ae316ce0a9575fe4df/LICENSE)

## Import and prepare source, with no AI calls

From this repository root:

```powershell
npm.cmd run benchmark:aacr:import
npm.cmd run benchmark:aacr:prepare -- --limit 2
```

The importer retains all references locally in ignored
`.benchmark-datasets/aacr/dataset.json`. It also emits `instances.jsonl` using
Alibaba's standard instance/reference field names. The recorded invalid anchor
may require an upstream correction before a strict external schema validator
accepts that reference; it is deliberately not silently normalized here.

Preparation fetches exact source/head commits into bare Git caches over public
HTTPS. It does not check out files, install dependencies, run hooks, execute
target code, or read production credentials. It uses Git transport rather than
GitHub's REST API. Network/repository failures remain visible; it does not switch
accounts or borrow tokens. `--limit` counts pending preparation attempts, not a
guarantee of successful cases. Default selection is deterministic and interleaves
languages without using reference findings. Up to four repository groups prepare
concurrently; PRs sharing a repository are sequential to avoid Git cache races.
Use `--concurrency 1` for serial preparation. An explicit smoke subset can be
selected by full case ID:

```powershell
npm.cmd run benchmark:aacr:prepare -- --case laravel__framework@0a5238acfc4ca99c363283bf3bb16e20905f2a39 --limit 1
npm.cmd run benchmark:aacr:prepare -- --case symfony__symfony@647870557cf275de666557e552e11e9a295b9d4a --limit 1
```

These small PHP PRs are convenience smoke cases, not a representative quality
sample. To attempt the rest of the pinned input, run `--limit 196`. Preparation
is resumable; frozen cases are reused, failed attempts can be retried, and no
failed case is replaced by a new PR. Each preparation batch updates `lock.json`;
copy it to a new versioned lock filename before extending the prepared cohort.
Use that saved filename with `--lock` and a new run directory to replay a cohort.
Do not run concurrent preparations against the same store.

Review follows OCR's range interpretation:
**`merge-base(source_commit, target_commit)..target_commit`**.
Both original refs and the resolved comparison SHA are preserved. A direct
source-to-head diff can accidentally include unrelated base-branch changes:
Cline PR 1808 initially produced 314 changed files that way. The original direct
adapter receipts are retained separately and cannot establish compatible results.
The corrected adapter first uses available local ancestry, then a bounded public
GitHub compare lookup on the exact refs, then bounded Git ancestry (64, 256, then
1,024 commits) until one common ancestor resolves. Public ancestry lookups share
55 anonymous API requests per process and preserve cache/rate receipts. An
exhausted/denied API falls back to Git, never to customer credentials.
Missing or ambiguous ancestry stays unavailable;
there is no fallback to a different diff or current branch tip. Bounded shallow
history is a limitation relative to upstream's full clone and must be disclosed.
The recorded upstream changed-line count is not blindly trusted as measured scope.
See [OCR range implementation](https://github.com/alibaba/open-code-review/blob/main/internal/diff/git.go).

Production input limits still apply: 64 KiB diff, 100 changed files, 64 KiB source
file, up to 10,000 eligible tree entries. Missing root license notices, unsupported
paths, oversized inputs, binary/non-UTF-8 files and truncated inventories can
reduce coverage. Original source license notices stay with their snapshots;
the dataset's Apache license does not relicense repository source.
Bounded fetches omit blobs larger than 64 KiB. Git reads disable implicit lazy
network fetches. Missing changed blobs can be reconstructed from exact-ref public
raw bytes, up to 2 MiB per blob, only after verifying their Git blob SHA. This
lets a large file with a small edit produce a bounded diff; large bodies do not
become available to the AI's 64-KiB source reader. Binary bytes retain their
identity and produce Git's normal binary-diff representation. Larger/unavailable
changed blobs remain `REVIEW_BLOB_LIMIT`. Unavailable
cases stay in the 196-PR coverage rather than being replaced by easier PRs.

## Plan and mock workflow validation

```powershell
npm.cmd run benchmark:aacr:run -- --mode plan --out .benchmark-runs/aacr-plan-v1
npm.cmd run benchmark:aacr:run -- --mode mock --max-cases 2 --max-requests 100 --out .benchmark-runs/aacr-mock-v1
```

Each prepared PR gets **two reviews**: baseline with bounded prepared context,
and investigation with production discovery plus search/read tools. Investigation
can read any allowed pinned Git blob lazily, including files outside the initial
24 prepared bodies. Production per-trial retrieval/tool budgets still apply.
Automatic import resolution remains language-dependent; tool reads do not imply
equivalent automatic context support in every language. This tests review-core
behavior, not hosted queue/delivery or deployed capacity.

Reference comments, defect labels, PR titles and descriptions are **never sent to
the review model**. The reference file is outside the model's tree/blob namespace.
The same frozen data, model, rules and limits are used for both variants, but
discovery can change grouping; this is not an isolated tools-only ablation.

Mock mode uses a simulated provider, not Claude/Codex subscription access, and
cannot establish accuracy, real latency, cost or token consumption. Every trial
is marked simulated. A finished run can still contain errors or partial coverage;
check the coverage, not just process completion.

Outputs:
- `run.json`: request reservations, model settings, hashes, per-group findings,
  usage, errors and coverage, using the existing resumable PR runner.
- `aacr-summary.json`: actual dataset counts and workflow status; accuracy remains
  null until reference matching is implemented and verified.
- `aacr-coverage.json`: **every one of the 196 PRs**, including unprepared,
  unavailable, unattempted, partial and completed cases.
- `pullpilot-findings.jsonl`: findings without reference answers.
- `aacr-judge-packet.json`: evaluation-only findings and original references,
  including categories, context requirements and left/right anchors.

No fuzzy string match or mock judge is presented as a quality score. The
evaluation packet is not yet a completed integration with Alibaba's semantic
judge. Align matching, issue categories, duplicate handling and failed/missing
denominators before comparing published scores. A PullPilot-to-OCR head-to-head
also requires running both on the same inputs/models and disclosed budgets.

## Real AI evaluation

The user authorized **Gemini 2.5 Flash with a $5 stopping threshold**, starting
with two PRs. The initial live smoke used five actual requests, 38,606 input and
5,249 output tokens, and returned no findings. One investigation was partial.
This is a smoke observation, not an accuracy result.
A real run uses existing
benchmark credentials in ignored `.env.benchmark`, never production `.env` or
customer vaults. The runner supports the same seven providers as PullPilot.

After that decision, the live command requires `--mode live --provider NAME
--model MODEL --rates pricing.json --max-usd AMOUNT --max-requests COUNT
--max-cases COUNT --out DIRECTORY`. Pricing must include dated HTTPS provenance
and per-million input/output model rates. See [budget controls](../pr-scale/README.md#live-execution-is-a-separate-gate).
The USD threshold is checked after each group and can overshoot by one group;
it is not a hard billing cap. Interrupted requests are not automatically replayed.
Changing dataset, model, implementation, source recipe or pricing requires a new
run directory. Unknown usage/cost remains unknown.

The paid smoke originally stopped because Google omitted cached-token metadata.
`costUsd` remains unknown in that case. The stopping policy now uses a separate
conservative `spendUpperBoundUsd`: known input tokens charged at full standard
input price, including any tokens that might actually get a cache discount;
known output tokens include thinking. Unknown input/output, cache creation,
unconfirmed requests or missing usage still stop dispatch. At the checked rates,
the two-PR smoke's bound is **$0.0247043**, not a claimed invoice. Pricing provenance
is in `gemini-pricing-20261025.json`.

An explicit `--continue-from prior/run.json` starts a new cohort and reuses
existing receipts without repeating paid requests. Review inputs, model,
production implementation, configuration and pricing must match. A completed
post-response cost stop can be finalized offline from all group receipts.
Both cohorts remain recorded; mixed orchestration cohorts are ineligible for
controlled quality comparisons.

For one **disjoint next batch** after preparation, `--exclude-run prior/run.json`
excludes previously attempted PRs only when the new pinned head and diff hash
match the paid input, and subtracts all preceding conservative spending
from `--max-usd`, which remains the approved **cumulative** threshold. It saves
`batch-lock.json`, preceding-spend provenance, and combined coverage/findings.
Changed comparison inputs retire the old trial from coverage and require a new
review; their earlier tokens and spend still count toward the same approval.
It rejects missing spending evidence and a second nested batch without a full
ledger. `--continue-from` and `--exclude-run` cannot be combined. For example:

```powershell
npm.cmd run benchmark:aacr:run -- --mode live --provider GEMINI --model gemini-2.5-flash --rates benchmarks/aacr/gemini-pricing-20261025.json --max-usd 5 --max-requests 2000 --max-cases 196 --exclude-run .benchmark-runs/aacr-gemini-smoke-v2/run.json --out .benchmark-runs/aacr-gemini-full-v1
```

This command requires the approved live credentials and an already prepared
cohort; it cannot make unavailable PRs reviewable. The maximum request reservation
is a safety limit, not a prediction of token use. A new approval is required
before increasing the user-approved total spending threshold.

As more source inputs become available, save a new lock and use
`--continue-from` with a new output directory. Append-only cohort extension
requires unchanged runner/source/model/pricing/configuration and preserves every
old input hash, completed/failed receipt, and the original spending ledger.
Previously charged failures are not automatically repeated. Coverage inherited
from different orchestration cohorts remains ineligible for controlled quality
claims. A following continuation carries the first disjoint batch's original
evidence automatically; it does not reset the original USD threshold.

The user subsequently authorized **Groq GPT-OSS 120B with a $3 stopping threshold**,
reserving $2 of the original $5 for the paused Gemini run. The credential named
`GROK_API_KEY` has Groq's format. `--credential-alias GROK_API_KEY` is an explicit,
GROQ-only, format-checked, process-local mapping; it never sends that key to xAI
or rewrites an env file. The Groq cohort has its own output directory, rates and
model identity. Do not combine model scores. The conservative Gemini reservation
and its assumptions are recorded in `gemini-spend-reservation.v1.json`.

Confirmed Gemini response-level failures (truncation, blocked response, invalid
JSON) have usage recorded before validation. Their known token-price bound can
be accounted for while delivery remains ERROR. Transport/rate-limit failures
with unconfirmed dispatch usage still pause the model run; they are never counted
as successful or priced as zero. Pricing a failure does not retry its request.

## Validation

```powershell
npm.cmd run benchmark:aacr:test
npm.cmd run benchmark:pr:test
```

Tests cover hash rejection, exact commit direction, reference isolation,
deterministic sampling, lazy reads beyond 24 source files, symlink exclusion,
cross-commit rejection, and actual production grouping/investigation with a
simulated provider. They make no paid API calls.
