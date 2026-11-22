# AACR benchmark handoff — updated 2026-11-21

Read this before continuing the benchmark. No model calls are needed to inspect
the saved state or regenerate its report.

## Bundled run: tuning bugs and their fixed versions (2026-11-21)

[Bundled run](../evaluations/security-fixes-bundled-20261121/README.md) at `948dd75`: a security comment posted inline at
the bug 43/54 (re-test 47, Phase 1 45), confirmed only 34. All four losses are labelling: the bug was found, explained
and confirmed but filed as BUG, CORRECTNESS or PERFORMANCE. 7 of 54 fixed versions got a security warning (3 firm);
[judged against source](../evaluations/security-fixes-bundled-20261121/control-judgments.json), 2 are false alarms, both
"Please check". Cut-off cases are now retried automatically (`state/retries`), and `--controls true` pairs each bug with
its fixed version.

The five changes of the [security improvement plan](../../docs/security-improvement-plan.md) are built (22 Nov,
`3a88124` to `c1ede03`), checked only offline, **untested by a live run**:
1. First pass: denial of service from outside input is SECURITY. Verifier: may add the SECURITY label (never
   remove it) and name the weakness.
2. Undecided verdicts may name missing definitions; they are looked up at the reviewed commit (base types
   followed) and checked once more (`REVIEW_MISSING_CODE_CHECK_ENABLED`, frozen per plan). Offline, AVideo's
   `Plugin::getAll` resolves to `objects/Object.php:99`.
3. Context for PHP, Ruby, Rust, C/C++ and C# by called name, and changed-source excerpts for them. Offline over
   the 54 tuning snapshots: 10 of 30 such cases gained related files, 25 gained changed source; other languages
   unchanged.
4. Claude prompt caching of the shared instructions only (no prompt text change).
5. Scorer: Kedro excluded, label mode `category` by default (stricter for Pull Pilot; OCR has no labels, so it
   stays on the text test), "Security comment on the code" first.
The benchmark adapter now has `--context product` and `--missing-code true`. Next: the one final run in the plan
(ask first). Do not run the reviewer after each change. Delegation mode is still untested.

## Phase 2 security changes: re-tested on tuning bugs (2026-11-21)

[Re-test](../evaluations/security-fixes-phase2-retest-20261121/README.md): security finding at the bug 48/54 (was 45;
OCR 46), but confirmed findings only 38/54 (was 42), and undecided findings 19 (was 9). The stricter rejection
wording made the verifier more cautious overall. Tuning bugs only, not held out, controls unrun; do not describe
the misses as fixed. The changes:
- The verifier no longer drops a rejected SECURITY finding: it is kept as possible ("worth a look") with the
  dispute as its uncertainty, and counted as `disputedSecurity`. With possible findings switched off it is
  dropped as before.
- The verifier may reject a SECURITY finding only with source showing the described input is blocked on that path.
  **Reverted in `a1147d9`** because it lowered confirmations.
- The first pass checks deleted or loosened guards, labels them SECURITY and names the weakness class.

Since then (both tested in the bundled run above):
- `13ec693`: undecided SECURITY findings are also posted inline, headed "Please check". They stay out of risk,
  analytics and the plan hash. So the measure that matches what authors see is now confirmed plus possible
  security findings, not confirmed only.
- `2179c1f`: the fixed-context runner saves every verifier decision as `verificationDecisions`;
  `security-score.cjs --with-dropped true` rescores as if nothing were dropped, without model calls.

Delivery database tests: start a disposable PostgreSQL on 127.0.0.1:55432 (database `pullpilot_test`), apply
migrations, set `DATABASE_URL` and `DELIVERY_TEST_DATABASE_URL` to it, and run vitest from a `D:` path. A
lowercase `d:` working directory loads vitest twice on Windows, and every file fails with "reading 'config'".

## Security-fix set Phase 1: tuning bugs run (2026-11-21)

Pull Pilot (fixed context, verifier on) and OCR v1.13.3 (Claude Code delegation) reviewed the 54 tuning bug cases with
`claude-sonnet-5-5` at commit `4c39427`: security finding at the bug 45 vs 46, located 51 vs 54, input tokens 2.2M vs 1.4M.
See the [report](../evaluations/security-fixes-phase1-20261121/README.md). Continue or rescore with
`node benchmarks/security-fixes/compare.cjs run|score` (state in the report folder). First fixes to try, on tuning bugs
only: keep unrefuted security candidates as possible instead of letting the verifier drop them (2 of 3 misses), and a
security pass for small guard-removing diffs. Holdout and fixed controls are unrun. Drop or rebuild CVE-2026-35492 (Kedro),
whose source change is only a version line.

## Larger security-fix set built (2026-11-20, no model calls)

72 real security bugs from 2026 public advisories, 8 per language, each a reversed fix with a fixed control:
see the [report](../evaluations/security-fixes-set-20261120/README.md). Run the fixed-context Claude runner with
`--store .benchmark-datasets/security-fixes`, or Claude Code mode with `--lock benchmarks/security-fixes/prepared-lock.v1.json
--prepared-store .benchmark-datasets/security-fixes`; score with `security-score.cjs --set benchmarks/security-fixes/security-fix-set.v1.json
--dataset .benchmark-datasets/security-fixes/dataset.json`. The local store (1.8 GB) holds the Git cache, snapshots and
answer key; `pairs.v1.json` records how to rebuild it. Tune on the 54 tuning bugs only; report "easy" cases (hint)
separately. Its tuning bugs were run on 21 Nov (section above).

## Security test set built (2026-11-20, no model calls)

All 53 AACR security references are audited ([audit](../evaluations/security-reference-audit-20261120/README.md)):
6 real bugs, 7 duplicates, 6 unverifiable, 34 non-actionable. The 11 PRs that failed preparation on 25 Oct
were prepared on 20 Nov, so all 31 security PRs are runnable. The [security set](../evaluations/security-set-20261120/README.md)
fixes a tuning/holdout split (22/9 PRs) and 15 control PRs. Use `prepared-lock.security-v1.json` as the
runners' `--lock` and score with `security-score.cjs`. Tune fixes on the tuning split only. The holdout holds a
single real bug, so a larger security set is needed before claiming a lead. The 20 Nov preparation rewrote
`.benchmark-datasets/aacr/preparation.json` and `lock.json`; the previous copies are in
`.benchmark-datasets/aacr/backup-before-security-prep-20261120/`.

## Partial: Pull Pilot vs Alibaba OCR on Claude (58 of 106 PRs, 2026-11-16)

The run stopped at the weekly usage boundary. On the 58 PRs both tools completed with `claude-sonnet-5-5`
(Claude Code 2.1.322, branch commit `13aaf09`): known defects Pull Pilot 36/242, OCR 81/242; security 2/16 vs
6/16; silent reviews 27 vs 10; input tokens 6,558k vs 2,173k. Location proxy only. Full numbers are in the
[report](../evaluations/ocr-vs-pullpilot-claude-20261114/REPORT.md); continue with
`npm run benchmark:ocr-compare -- run` (see the [guide](../evaluations/ocr-vs-pullpilot-claude-20261114/README.md)).

What the saved results show about Pull Pilot's side:

- The first pass is where findings are lost. It raised 60 candidates on 58 PRs; the verifier rejected 2.
- Short changes are the weak spot: 16 of the 22 PRs with a diff of 4 KB or less were silent. The low C# and PHP
  counts are the same problem (8 of 9 C# PRs and 6 of 7 PHP PRs were silent), not missing rule packs.
- Coverage was not the cause: all but one known issue was in a file Pull Pilot reviewed.
- The comparison was not like for like. OCR's delegation mode lets Claude read the repository; the Pull Pilot
  adapter allows no tools. Pull Pilot's own delegation mode (`pullpilot delegate review`) was not run.

## Not measured: recall change of 2026-11-17

Reviewer commit `7746cc8` changes the first-pass prompt: recall checks before a silent answer, a candidate
pass sent only when the verifier follows, and a per-hunk work record. Commit `e5ee8a0` replaces the two labels
on each changed line with one short label. Commit `fafa3bb` adds a runner for Pull Pilot's delegation mode
and a `--cases` option for the fixed-context adapter. **None of these has had a live run.** Do not describe the silent-review gap as fixed until one exists. To measure on a sample of the 58 PRs,
with a JSON array of case IDs in `cases.json`:

```sh
node benchmarks/aacr/claude.cjs --mode live --model claude-sonnet-5-5 --verify-findings true \
  --max-sessions 200 --cases cases.json --out .benchmark-runs/recall-fixed
npm run benchmark:aacr:pullpilot-delegate -- --lock benchmarks/aacr/prepared-lock.v1.json --cases cases.json \
  --model claude-sonnet-5-5 --prepared-store .benchmark-datasets/aacr --work .benchmark-runs/w \
  --out .benchmark-runs/recall-delegate
```

Both use the Claude subscription. Compare with the saved 16 November results on the same PRs; because the
prompt was written after reading those results, the same PRs are not a held-out test.

Prompt size was measured offline on the same 58 PRs (`npm run benchmark:aacr:prompt-size`, bytes, no model calls):

| Reviewer commit | Groups that fit | Prompt | Labelled diff | System prompt | Context |
| --- | --- | --- | --- | --- | --- |
| `8dfaaf3` (as compared with OCR) | 102 of 102 | 6,526 KB | 1,610 KB | 1,327 KB | 3,590 KB |
| `7746cc8` (recall change only) | 100 of 102 | 6,614 KB | 1,443 KB | 1,592 KB | 3,580 KB |
| `e5ee8a0` (with short labels) | 102 of 102 | 6,405 KB | 1,114 KB | 1,631 KB | 3,660 KB |
| `6f12290` (related context only) | 102 of 102 | 5,261 KB | 1,114 KB | 1,631 KB | 2,517 KB |
| `34b60b3` (24 KiB / 10-file groups) | 77 of 77 | 4,243 KB | 1,114 KB | 1,237 KB | 1,893 KB |

Sizes are in units of 1,000 bytes; the saved files are [8dfaaf3](../evaluations/ocr-vs-pullpilot-claude-20261114/prompt-size-8dfaaf3.json),
[7746cc8](../evaluations/ocr-vs-pullpilot-claude-20261114/prompt-size-7746cc8.json) [e5ee8a0](../evaluations/ocr-vs-pullpilot-claude-20261114/prompt-size-e5ee8a0.json), [6f12290](../evaluations/ocr-vs-pullpilot-claude-20261114/prompt-size-6f12290.json)
and [34b60b3](../evaluations/ocr-vs-pullpilot-claude-20261114/prompt-size-34b60b3.json).
Do not benchmark `7746cc8` on its own: its longer system prompt pushes the single-file Checkmate and laravel
groups past the 96 KB prompt limit.

Where the cost went, and what changed:

- **Requests, not request size.** Per request the two tools were close (about 46k and 38k input tokens), but
  Pull Pilot made 143 requests on these PRs (102 groups plus 41 verifier requests) where OCR made 58.
  `34b60b3` raises the default group size to 24 KiB / 10 files: 77 groups instead of 102.
- **Unrelated context.** The benchmark supplies the first four frozen files in alphabetical order, mostly
  READMEs and changelogs: 193 Markdown files, about 980 KB of the 1.6 MB of related-file text. `6f12290`
  shows prose only when it names changed code, gives code files that use no changed name a 2,000-character
  head, and selects windows around changed names in non-JavaScript files. Context fell 30%.
- **Line labels.** `e5ee8a0` cut label overhead from 102% to 40% of the diff.

Together the prompt bytes are 35% lower than at `8dfaaf3`. If tokens fall in proportion, Pull Pilot would
use about 4.3M input tokens on these PRs instead of 6.6M, still about twice OCR's 2.2M; this is an
estimate, not a measurement. The remaining gap is structural: the verifier re-sends each group's prompt,
and fixed context is sent up front where OCR reads files on demand.

Pull Pilot has two ways to read files on demand, and the comparison used neither: Claude Code delegation mode
(`pullpilot delegate review`, where the agent reads with `pullpilot context` commands; runner `npm run benchmark:aacr:pullpilot-delegate`)
and hosted investigation tools (`REVIEW_INVESTIGATION_ENABLED`; off by default until 22 November 2026, **on by
default since then**, branch `feature/investigation-default`, with a one-pass fallback for groups too large for
tool mode; the security-fix benchmark runs it with `--investigate true`, not yet run live). `279484a` stops the tool mode from
also pasting related files: they are listed by path, changed-file source is kept within 20 lines of each hunk,
and citations are checked against what was shown or read. First request with tools on, same 58 PRs: 3,747,070 ->
3,130,773 bytes (-16%), context -40% (`npm run benchmark:aacr:prompt-size -- --investigation true`). Each tool turn
re-sends that request. Whether tool mode costs less in total than fixed context depends on turn count, which is
not measured. Two single-file groups (Checkmate, laravel) are too large for tool mode; they are now reviewed in one
pass (`PROMPT_LIMIT`) instead of failing.

## Latest: all 34 security references audited, six PRs re-reviewed (2026-11-14)

The [security-reference audit](../evaluations/security-reference-audit-20261114/README.md)
covers the 14 references the 2026-10-31 audit left out, with zero model calls.
Across all 34 security references on the 103 completed PRs, 4 are supported
distinct defects: Cline nonce reuse, WaveTerm token logging (90a57d5), Appwrite's
dropped API-domain deny entry and WaveTerm swap-token logging (61b0fb4). The rest
are 6 duplicates, 18 non-actionable and 6 unverifiable.

The six PRs holding the 14 references were [re-reviewed](../evaluations/security-rerun-20261114/README.md)
with **Claude Code `claude-sonnet-5-5`**, reviewer `7c3300a`, verification on. The
per-PR findings are committed this time. Both new supported defects were reported
and confirmed. **`gpt-6.1-sol` is no longer offered by Codex on this account**
(`model_not_found`; the runner now reports `CODEX_MODEL_UNAVAILABLE`). Any new Codex
run uses a different model and is a new configuration. The account also reports
only one usage window, so `--max-used-percent` stops with
`CODEX_PLAN_LIMIT_UNCONFIRMED` until the runner accepts a single window.

urllib3 #5126 is still open: a one-line checklist experiment did not help and was
reverted. See the [recheck](../evaluations/urllib3-5126-recheck-20261114/README.md).

## Latest: AACR re-check with the current reviewer (2026-11-02)

Read the [re-check](../evaluations/aacr-recheck-20261102/README.md) first. It
reran the same 106 PRs with reviewer `c27b9aa`, `gpt-6.1-sol`, and finding
verification on. The runner gained `--verify-findings` and `--max-used-percent`
in `05abc47`. The run stopped at the usage limit after 75 PRs, 71 completed. On
the 52 PRs both runs completed, location matching found 30 of 193 real defects,
up from 17, and 6 of 21 security references, up from 2. This is a model-free
proxy with no AI judging yet. That saved run was later deleted.

**Finished 2026-11-03.** The 31 unattempted PRs and the 4 failures were reviewed
in a separate run with the same settings, joined by adding totals: 103 of 106
completed. See the [completed re-check](../evaluations/aacr-recheck-completion-20261103/README.md);
its lock is `prepared-lock.remaining-20261103.json`, every finding is in
`codex-status.v3.json`, and per-PR diff hashes are in the report's
`input-fingerprints.json`, so judging needs no local run folder.

**The three repeat failures were Pull Pilot bugs, fixed after `82e63e2`.**
laravel and Checkmate: per-line evidence labels (32 hex each) tripled a 33-38 KB
single-file change past the 96 KB prompt cap, so the request was refused before
any model call; labels are now 12 hex. langflow: an empty `__init__.py` marked the
whole review `PARTIAL`; files with no changed text now count as done. Results from
reviewer `c27b9aa` and later runs are not like-for-like, because the prompt changed. Checkmate, laravel and
langflow fail the same way every time. Next: AI judging of the findings.

## Missing-code follow-up completed (2026-11-02)

Read the [follow-up results](../evaluations/paired-context-followup-20261031/README.md)
and [per-case results](../evaluations/paired-context-followup-20261031/results.json)
before reopening any paired-baseline case. With connecting code supplied, the
unchanged reviewer at `7ca709f` (`gpt-6.1-sol`, medium) confirmed 8 of 10 strict
expected targets, up from 6, with no warnings on the 10 fixed controls.
ULID (validator #1660) and JSON output (fast-json-stringify #899) are now
confirmed. date-fns #4179 was found and verified, then discarded when evidence
validation failed the whole review over one context file cited as `head`.
Commit `c27b9aa` fixes that; a live re-run at `c27b9aa` confirmed the target and
kept the fixed control silent. urllib3 #5126 still omits the
credential-on-redirect consequence.

Inputs were rebuilt from pinned public sources. All 20 committed visibility
records match, but per-case input hashes differ because of one equal-length
context label. The run had two batches, because a zero-usage Codex request
failure stopped the first; no review was repeated. Findings were compared with
the targets with AI assistance. Per-finding source inspection is pending. Keep
the original baseline and the Cline/WaveTerm detections unchanged.

## Separate 20-change public-fix paired baseline (2026-10-31)

The unchanged reviewer at `7ca709f`, with `gpt-6.1-sol`, reviewed ten new public
fix pairs: ten reverse-fix regressions and ten forward fixed controls. All twenty
reviews and thirty model sessions completed; twenty saved-answer groups replayed
offline. The ten controls produced no confirmed or possible warnings. Eight
buggy changes had confirmed supported findings, and two only possible findings.

Strict predeclared consequences: six confirmed, two possible, two security
consequences not explicitly reported despite related valid findings. Input
excerpts omitted integration evidence for some possible findings; do not call
this an established hosted-production discovery failure. Read the
[baseline report](../evaluations/fresh-pr-pairs-20261031/README.md) and
[current status](../current-status.json) for the exact settings and limits.
This is separate from AACR and does not alter its historical scores or the
successful Cline/WaveTerm retest. No production review code changed.

## Latest: current reviewer detected both audited security targets (2026-10-31)

The two supported historical targets, Cline nonce reuse and WaveTerm credential
logging, were reported and confirmed by the product verifier in the fresh retest
of commit `c78059f` with `gpt-6.1-sol`. Four groups completed; their saved answers
reproduced offline. The run used seven confirmed model sessions. See
[current results](../evaluations/current-version-two-case-20261031/README.md),
[case status](../current-status.json) and [the benchmark list](../../docs/benchmark-results.md).

These two cases are `DETECTED_IN_LATEST_RETEST`, not current unresolved misses
based solely on the older audit. Keep the historical scores below intact.
Broader recall, clean controls, other providers and deployed behavior remain
separate measurement work. A fresh regression can reopen a target.

Private receipts: `.benchmark-runs/current-two-case-20261031-v1/`. Full details
and source pins are in the sanitized report; this is one run per case, not an
independent accuracy evaluation. No new model calls are needed to read it.

## Earlier: PullPilot + Claude reviewed the 90 leftover PRs (2026-10-26, macOS)

The PRs Codex never completed (20 timeouts + those without source) were reviewed
by PullPilot's Claude adapter with `claude-sonnet-5-5`, then judged by
`claude-opus-5-5` with the unchanged `adjudicate.cjs` instructions. Public
results: [claude-review-status.v1.md](claude-review-status.v1.md) and
[claude-review-status.v1.json](claude-review-status.v1.json). This is a separate
cohort; it is **not** pooled with Codex and covers different PRs.

- Source: 110 non-completed PRs re-prepared with `prepare.cjs`; 90 froze, 20 are
  not reviewable (11 commits gone, 5 diff-limit, 3 file-limit, 1 no licence).
  ClickHouse needed a 15-minute Git fetch limit (`prepare-long-timeout.cjs`).
- Store: `.benchmark-runs/aacr-claude-leftovers-store/` (lock lists only those 90;
  Codex-completed PRs are marked `EXCLUDED`).
- Review run: `.benchmark-runs/aacr-claude-live-v3/` (continues the 2-PR trial in
  `-v2`). 88 COMPLETE, 2 PARTIAL only because binary/no-text files were skipped.
  202 sessions, 7.7M input / 173k output tokens. `-v1` is a failed attempt kept on
  record: a relative `--claude` path never reached Claude.
- CLI: a private Claude Code 2.1.310 in `.benchmark-runs/claude-cli/` (the global
  install is 2.1.207 and needs admin). Pass its absolute path to `--claude`.
- Fix: `claude-client.cjs` now keeps `USER` for the subprocess. macOS reads the
  subscription login from the Keychain under it; without it the CLI reports
  logged-out. `LOGNAME` stays stripped because it breaks the lookup.
- Judging: `.benchmark-runs/aacr-claude-review-adjudication-v1/`
  (`node .../report.cjs` regenerates the public report without model calls).

Across both cohorts PullPilot has now reviewed 176 of 196 PRs (86 Codex, 90
Claude); 20 are not reviewable. Scores are reported per cohort only.

## Earlier: Claude checked Codex's 68 findings (2026-10-26, macOS)

All 68 Codex candidate findings (49 PRs) were judged by Claude (`claude-opus-5-5`,
Claude Code session subagents, subscription; no API keys, no `.env.benchmark`).
Public results: [claude-adjudication-status.v1.md](claude-adjudication-status.v1.md)
and [claude-adjudication-status.v1.json](claude-adjudication-status.v1.json).
These are **provisional, reference-assisted model judgments**, kept separate
from the Codex review receipts and from any Codex adjudication cohort.

**Why it was done this way.** This machine had a fresh clone without
`.benchmark-runs/` or `.benchmark-datasets/`, so `adjudicate.cjs` could not load
its inputs. Instead, inputs were rebuilt from public sources and proven identical:

- AACR `positive_samples.json` was downloaded at the pinned commit; the SHA-256
  matches `upstream.json`.
- Source for the 49 PRs was re-prepared with `prepare.cjs` into a separate store.
  For **all 49**, the rebuilt diff reproduces Codex's published file-group IDs
  (sha256 of each reviewed diff group) exactly. The only difference found was the
  length of short blob IDs in `index` header lines (7/8/9 characters, which depends
  on the Git cache size); the length Codex saw was recovered per PR.
- Findings were taken from `codex-status.v2.json` with the report-only fields
  (`caseId`, `reviewStatus`, `verification`) removed, in the original order.
- The judge prompt is `adjudicate.cjs`'s `INSTRUCTIONS`, unchanged, plus the same
  `sourceInput()` payload. Every decision passed `validateDecisions()` (exact
  source-line citations, duplicate and match rules).

**Differences from the Codex adjudicator, disclosed in the report.** Judges read
a line-numbered rendering of the same input, could re-run the citation checker
before submitting, and were isolated by instruction rather than by the sandboxed
CLI adapter. The local Claude CLI is 2.1.207, below the adapter's 2.1.248, and
was not updated. Claude has no remaining-allowance API, so none was recorded.

**Private state (Git-ignored):** `.benchmark-runs/aacr-claude-adjudication-v1/`
holds the scripts (`rebuild-sources.cjs`, `verify-sources.cjs`,
`build-judge-inputs.cjs`, `report.cjs`), `adjudication-run.json` (cohort,
batches, per-PR input/prompt hashes, decisions), prompts, decisions, the blind
second-opinion audit, and the rebuilt store. Regenerate the public report
without model calls: `node .benchmark-runs/aacr-claude-adjudication-v1/report.cjs`.

**Still open:** 20 timed-out reviews and 90 source-unavailable PRs are outside
every score. Recall uses raw, non-deduplicated reference comments. No human has
confirmed the verdicts. Changing the judge model or prompt starts a new cohort.

The Codex state below is unchanged and remains authoritative for the reviews.

## Historical Codex baseline

Claude Code now has a separate subscription adapter:
`npm.cmd run benchmark:aacr:claude`. Read the Claude section of [README.md](README.md)
for installation, sign-in, a two-PR smoke run, continuation and public reports.
It does not read `.env.benchmark` or use API-key fallback. Disable account-level
extra usage in Claude for a subscription-only spending boundary. No live Claude
reviews were run during implementation: this machine had no saved Claude login.
Mocked tests and a zero-inference plan validate the adapter; live integration
and subscription metadata acceptance still need confirmation with a signed-in CLI.
Claude starts a separate cohort and **must not reuse Codex checkpoints**.
The Codex state below remains its own authoritative result.

- Workflow: **Codex-plan delegated fixed-context baseline**, model `gpt-6.1-sol`.
- Uses existing ChatGPT/Codex CLI sign-in; API-key fallback is disabled.
- Pinned Alibaba evaluation input: **196 PRs**, 50 repositories, 10 languages.
- **106** PRs have prepared source; **90** source preparations are unavailable.
- **86** completed reviews, **20** timed-out reviews, **0** prepared PRs pending.
- **68 candidate findings**, still unadjudicated; these are not 68 confirmed bugs.
- **178** cumulative Codex sessions; **158** metered and **20** unconfirmed.
- Reported usage: **4,411,357 input tokens**, **34,451 output tokens**.
  Whole-run totals are unknown because timed-out sessions lack usage.
- All prepared pending PRs were processed; there is no new stop reason. The run
  remains `PARTIAL` because it retains the original 20 timed-out reviews. Source
  for another 90 PRs is still unavailable. Saved allowance snapshots are historical.
- Published summary: [codex-status.v2.md](codex-status.v2.md).
- Published coverage/findings/provenance: [codex-status.v2.json](codex-status.v2.json).

This baseline does **not** exercise the hosted search/read investigation loop,
deterministic scanners, queues or GitHub delivery. Keep it separate from
Gemini/Groq runs and from future tool-enabled Codex experiments.

## Exact local restart point

Authoritative checkpoint:

```text
.benchmark-runs/aacr-codex-live-v7/codex-run.json
```

Prepared input store:

```text
.benchmark-datasets/aacr/
```

Both directories are Git-ignored. Another assistant in this same workspace can
use them. A fresh clone gets the runner, reports and this note, **not** these
checkpoints or prepared source objects. For another machine, privately preserve
the input store and Codex run directories, or restore a verified equivalent.
Do not substitute newly collected inputs when frozen hashes differ. Do not copy
`.env` files or authentication tokens into the public repository; sign in to
Codex normally on the destination machine.

## Completed continuation; do not repeat it

The user-requested continuation from v6 to v7 completed at
`2026-10-25T21:08:26.048Z`. It reviewed all **29** previously pending PRs in
**62** new sessions, with no new failed reviews and **25** additional candidate
findings. It used **1,759,196** reported input and **12,272** output tokens through
the existing Codex ChatGPT sign-in, with no provider API keys or API fallback.

The model and CLI are unchanged. The 57 previously completed reviews and the
20 failed-review receipts were checked against v6 and are unchanged, apart from
continuation provenance. The new checkpoint already includes inherited receipts;
do not add parent counts again. No inference is needed to inspect this state.

There are **no pending prepared PRs left to resume**. Do not start another run
expecting those 29 PRs to be pending. The 20 timed-out reviews remain failed;
any explicit retest needs a separately recorded decision/cohort. Expanding source
coverage for the 90 unavailable PRs is separate work. Check live allowance before
any subsequently authorized inference; old snapshots do not establish today's limits.

Regenerate the current report with **no model calls**:

```powershell
npm.cmd run benchmark:aacr:codex:report -- --run .benchmark-runs/aacr-codex-live-v7/codex-run.json --out benchmarks/aacr
```

After a future continuation, report its latest checkpoint alone: it already
contains inherited receipts. Do not add parent counts again.

## Matching and scores

A provisional Claude judgment now exists (see the top of this file). A Codex-judged
cohort from the private packet is still pending. The evaluation-only references/findings are in:

```text
.benchmark-runs/aacr-codex-live-v7/codex-judge-packet.json
```

The runner produces this packet after review. References must never reach the
review model. The upstream export also contains one recorded invalid reference
anchor; preserve that warning rather than inventing coordinates.

Next work: verify the 68 candidate findings against reference issues; align issue categories, duplicate handling,
additional valid findings, and failed/missing-review denominators. Implement and
validate semantic judging before reporting precision, recall or F1. No completed
integration with Alibaba's semantic judge is claimed. A filename/line/string
match alone is not an accuracy score.

## Code, tests and source control

- Runner: `codex.cjs`; client/auth isolation: `codex-client.cjs`.
- Read-only quota checks: `codex-limits.cjs`; publisher: `codex-report.cjs`.
- Last implementation validation: `npm.cmd run benchmark:aacr:test` — **41 tests passed**.
  This continuation changed reports/docs only; saved receipts and counts were
  checked without further model calls or changes to the runner.
- Recent implementation commits: `212be80`, `2688f16`, `b7de9c3`, `c76fe8d`.
- GitHub pushes last failed with **HTTP 403: account suspended**. Local commits
  are not proof that GitHub received the work. Do not force-push or change login.

Switching the assistant used to maintain this project does not require changing
the benchmark review model. Changing that review model starts a separate cohort.
