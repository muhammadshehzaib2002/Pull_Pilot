# Benchmark results

One page with every review-quality result Pull Pilot has recorded so far, in plain
numbers. Each row links to the full report, which has the method, the raw
receipts and the limits. Nothing here has been checked by an independent human
reviewer yet; the judging was done by an AI model against the source, so treat
these as honest development numbers, not production accuracy.

The [20-reference source audit](missed-defect-audit-20261031.md) separates raw
unmatched security references from supported distinct defects, duplicates,
non-actionable claims and unverifiable cases. The counts below retain their
original denominators; they are not independently confirmed vulnerability counts.
The audit made no new model calls or accuracy-improvement claim.

## Headline

- **Latest (21 Nov, bundled run): first false-warning measurement. Pull Pilot warned on 7 of the 54 fixed versions; read against the source, only 2 are false alarms, both posted as "Please check".**
  The other 5 point at gaps the fixes left (SSRF via redirects in pyLoad and koel, removed cover filtering in SiYuan) or
  are correct but minor. On the 54 bugs, a security comment posted inline at the bug: 43/54 (re-test 47, Phase 1 45);
  every loss is a bug still found but labelled as non-security. Tuning bugs, one run. See the [bundled run](../benchmarks/evaluations/security-fixes-bundled-20261121/README.md).
- **21 Nov: after the Phase 2 security changes, Pull Pilot names 48 of the 54 tuning bugs as security issues (was 45; OCR 46), but confirmed findings alone fell from 42 to 38.**
  The verifier became more cautious: undecided ("worth a look") findings rose from 9 to 19. Same tuning bugs the
  changes were written from, one run each, no fixed controls. See the [re-test](../benchmarks/evaluations/security-fixes-phase2-retest-20261121/README.md).
- **21 Nov: on the 54 tuning bugs of the security-fix set, Pull Pilot and Alibaba OCR are level.**
  With `claude-sonnet-5-5`, a security finding at the reintroduced vulnerability: Pull Pilot 45 of 54, OCR 46 of 54
  (located at all: 51 vs 54). Pull Pilot used 2.2M input tokens to OCR's 1.4M. In two of Pull Pilot's three misses its
  own verifier rejected the real bug. Tuning bugs only: the holdout and fixed controls are unrun, so this is not a final
  ranking and measures no false warnings. See the [Phase 1 report](../benchmarks/evaluations/security-fixes-phase1-20261121/README.md).
- **Latest (20 Nov): a larger security test of 72 real bugs from 2026 advisories, 8 per language.**
  Each public fix with one GitHub commit becomes a bug case (the fix reversed, tests withheld) and a fixed
  control. 18 bugs are held back for final checks. Reversed fixes are easier than real changes that introduce a
  vulnerability, so scores here are an upper bound; 23 cases also delete code naming a security term. Its
  tuning bugs were run on 21 Nov (above). See the [set](../benchmarks/evaluations/security-fixes-set-20261120/README.md).
- **Latest (20 Nov): all 53 AACR security references are now audited; only 6 are distinct real bugs.**
  The last 19 references, on 11 PRs that had never been prepared, were checked against the source: 2 new
  real bugs (an LVGL heap overflow and an LVGL use-after-free), 1 duplicate and 16 non-actionable. With the
  earlier audits: 6 real bugs, 7 duplicates, 6 unverifiable and 34 non-actionable. These now form a fixed
  [security test set](../benchmarks/evaluations/security-set-20261120/README.md) with a tuning/holdout split
  and 15 control PRs. Six bugs is too few to rank tools; no run has covered all 31 security PRs yet.
- **Latest (16 Nov): against Alibaba Open Code Review on Claude, Pull Pilot's fixed-context adapter located fewer than half as many known bugs.**
  On the 58 Alibaba PRs both tools completed with `claude-sonnet-5-5`, Pull Pilot pointed at 36 of 242 known
  defects and OCR at 81. Pull Pilot returned nothing on 27 PRs (OCR on 10), most of them short changes: 16 of
  the 22 PRs with a diff of 4 KB or less were silent. Its verifier rejected only 2 of 60 candidates, so the
  loss is in the first pass. Pull Pilot's findings landed on a known issue more often (74% against 64%) and it
  used about three times the input tokens. The two sides did not have the same access: OCR could read the
  repository, the Pull Pilot adapter could not, and Pull Pilot's own delegation mode was not run. Scored by
  location only, on 58 of 106 PRs. See the [report](../benchmarks/evaluations/ocr-vs-pullpilot-claude-20261114/REPORT.md).
  A [recall change](../benchmarks/aacr/HANDOFF.md) made on 17 Nov in response has **not been measured**.
- **Latest (14 Nov): the "12 of 34 security bugs" counts mostly non-bugs.** All 34
  security references on the 103 Alibaba PRs have now been checked against the source.
  Only **4 are distinct real defects**; the rest are 6 duplicates, 18 non-actionable
  comments and 6 that cannot be verified. See the
  [new audit](../benchmarks/evaluations/security-reference-audit-20261114/README.md).
  All four have since been detected in targeted retests: Cline and WaveTerm on 31 Oct,
  and Appwrite and the second WaveTerm case on 14 Nov, when the six PRs holding the
  newly audited references were
  [re-reviewed with Claude Code](../benchmarks/evaluations/security-rerun-20261114/README.md),
  with every per-PR finding saved. That run used a new model (`claude-sonnet-5-5`),
  because Codex no longer offers `gpt-6.1-sol` here. urllib3 #5126 is
  [still not caught](../benchmarks/evaluations/urllib3-5126-recheck-20261114/README.md).
- **Against Codex on its own (5 Nov), same model, same 103 Alibaba PRs: a tie on ordinary bugs, Pull Pilot ahead on security.**
  Plain Codex with a plain prompt pointed at 79 of 441 known bugs, Pull Pilot 72.
  Pull Pilot pointed at 12 of 34 security bugs, plain Codex 4. Most of Pull Pilot's
  security matches come from a batch whose per-PR findings were lost, so they cannot
  be checked one by one. See the
  [full comparison](../benchmarks/evaluations/plain-codex-full-20261105/README.md).
- **Latest: on the same Alibaba pull requests, today's Pull Pilot pointed at about half again as many known bugs as on 28 October.**
  On the 84 pull requests both runs completed, it located 53 of 338, up from 36,
  and 7 of 26 security bugs, up from 2. Across all 103 of 106 that completed, it
  located 72 of 441 known bugs (16.3%) and 12 of 34 security bugs. Scored by
  location (same file, within 3 lines), with no AI judging. See the
  [completed re-check](../benchmarks/evaluations/aacr-recheck-completion-20261103/README.md).
- **With the missing code supplied (2 Nov), 8 of 10 expected bugs were found, up from 6, and there were still no warnings on the 10 fixed controls.**
  The 2 November run supplied the connecting code to the four partly
  successful pairs. It used the same reviewer (`7ca709f`) and model. The ULID
  and JSON-output targets are now confirmed. The Austrian month bug was found
  and verified, then lost when Pull Pilot rejected the whole review over one
  mislabelled citation. That is fixed in `c27b9aa`, and a live re-run at the
  fix confirmed the bug with no warning on its fixed version. The proxy-redirect
  credential risk is still not reported. 19 of 20 reviews completed, with 31
  model sessions. Inputs were rebuilt from pinned public sources, and all 20
  reviewer-visibility records match. Findings were compared with the targets by
  an AI and have not been source-checked one by one. See the
  [follow-up results](../benchmarks/evaluations/paired-context-followup-20261031/README.md).
- **Balanced baseline (31 Oct), before the follow-up: 20 completed reviews, no warnings on ten fixed
  controls.** On ten new-to-the-checked-local-inventory public-fix pairs, eight
  bug reconstructions produced confirmed valid findings and two produced only
  possible findings. Strict matching confirmed six expected target consequences;
  two were possible and two security consequences were not explicitly described,
  although related real defects were reported. See the
  [paired baseline and limits](../benchmarks/evaluations/fresh-pr-pairs-20261031/README.md).
  These are selected-source reverse-fix regressions and forward controls, not
  original introducing PRs or a general production accuracy measurement.
- **Latest targeted check: both historical security cases were detected.** The
  2026-10-31 retest of commit `c78059f` reported Cline's authentication-nonce reuse
  and WaveTerm's credential logging; the product verifier confirmed both. All
  four review groups completed and reproduced offline. See the
  [current-version results](../benchmarks/evaluations/current-version-two-case-20261031/README.md)
  and [case status](../benchmarks/current-status.json). Treat these two detection
  gaps as detected in that setup, not as current open failures from old reports.
- **Historical finding-quality evidence:** On Alibaba's public
  benchmark, 56 of 59 judged findings were valid. On eight real open-source pull
  requests, it made 0 incorrect comments.
- **Full-cohort recall still needs a fresh measurement.** In the historical
  2026-10-28 cohort, 41 of 86 reviews reported nothing and matched 0 of 26 raw
  security references. These are old matching results, not a measurement of the
  current version. The two-case retest does not replace the full cohort.
- **On planted bugs it does well.** 49 of 50 planted bugs found across 97 cases,
  and 10 of 10 in two smaller runs, with few or no false warnings.

## All runs

| Run | What was tested | Result | Model | Report |
| --- | --- | --- | --- | --- |
| urllib3 #5126 recheck, 2026-11-14 | Bug and fixed versions with the 2 Nov inputs; reviewer `b87d1cb` and `7c3300a` (one extra checklist line, later reverted) | Credential-on-redirect consequence not reported by either; related defects found; fixed controls silent. 6 sessions | Claude Code (`claude-sonnet-5-5`) | [recheck](../benchmarks/evaluations/urllib3-5126-recheck-20261114/README.md) |
| Pull Pilot vs Alibaba OCR on Claude, 2026-11-14 to 16 (partial: 58 of 106 PRs) | AACR PRs; Pull Pilot fixed-context Claude adapter (no tools, verification on) vs OCR v1.13.3 official Claude Code delegation mode (may read the repository); branch commit `13aaf09` | On the 58 PRs both completed: known defects Pull Pilot 36/242 (15%), OCR 81/242 (33%); security 2/16 vs 6/16; human-written defects 9/43 vs 18/43; findings 58 vs 132 (74% vs 64% on a known issue); silent reviews 27 vs 10; input tokens 6,558k vs 2,173k. Stopped at the weekly usage boundary. Pull Pilot's own delegation mode was not run. Model-free location proxy; no AI or human judging | Claude Code (`claude-sonnet-5-5`) | [report](../benchmarks/evaluations/ocr-vs-pullpilot-claude-20261114/REPORT.md), [guide](../benchmarks/evaluations/ocr-vs-pullpilot-claude-20261114/README.md) |
| Security-audit PRs re-reviewed, 2026-11-14 | The 6 AACR PRs holding the 14 newly audited security references; reviewer `7c3300a`, verification on | 6 of 6 completed. Both supported defects reported and confirmed (2/2); 7 of 14 references located; no findings on the 3 PRs with only non-actionable references. Per-PR findings committed. New model, not like-for-like | Claude Code (`claude-sonnet-5-5`) | [re-run](../benchmarks/evaluations/security-rerun-20261114/README.md) |
| Security-fix set bundled run, 2026-11-21 | Pull Pilot at `948dd75` (stricter rejection reverted, undecided security posted as "Please check"), 54 tuning bugs each followed by its fixed version | Security comment posted inline at the bug: 43/54 (any security finding 44; confirmed only 34). Fixed versions with a security warning: 7/54 (3 firm); judged against source, 2 false alarms, both "Please check" | `claude-sonnet-5-5` | [report](../benchmarks/evaluations/security-fixes-bundled-20261121/README.md) |
| Security-fix set Phase 2 re-test, 2026-11-21 | Pull Pilot after commit `3c5882b` (keep disputed security findings, stricter rejection, removed-guard check), same 54 tuning bugs | Security finding at the bug: 48/54 (was 45; OCR 46). Confirmed findings only: 38/54 (was 42). Undecided findings 19 (was 9). Controls unrun | `claude-sonnet-5-5` | [report](../benchmarks/evaluations/security-fixes-phase2-retest-20261121/README.md) |
| Security-fix set Phase 1, 2026-11-21 | Pull Pilot (fixed context, verifier on, commit `4c39427`) vs Alibaba OCR v1.13.3 (Claude Code delegation), 54 tuning bug cases | Security finding at the bug (location proxy plus security-text test): Pull Pilot 45/54, OCR 46/54; located 51 vs 54; input tokens 2.2M vs 1.4M. Verifier rejected 2 real bugs. Holdout and controls unrun | `claude-sonnet-5-5` | [report](../benchmarks/evaluations/security-fixes-phase1-20261121/README.md) |
| Security-fix set built, 2026-11-20 | 72 public 2026 advisories with one GitHub fix commit, 8 per language; reversed fix as bug case, fix as control | 72 bugs, 72 controls; 54 tuning, 18 holdout; 23 with security terms in removed code. Built from 173 attempts. Zero model calls; no review run yet | None (offline construction) | [set](../benchmarks/evaluations/security-fixes-set-20261120/README.md) |
| Security-reference source audit and security set, 2026-11-20 | The last 19 AACR security references, on 11 PRs prepared on 20 Nov; then all 53 combined into a test set | 2 supported, 1 duplicate, 16 non-actionable. All 53: 6 real bugs, 7 duplicates, 6 unverifiable, 34 non-actionable. Set: 31 PRs (22 tuning, 9 holdout), 15 controls. Zero model calls | Claude-assisted source assessment | [audit](../benchmarks/evaluations/security-reference-audit-20261120/README.md), [set](../benchmarks/evaluations/security-set-20261120/README.md) |
| Security-reference source audit, 2026-11-14 | The 14 security references on the 103 completed AACR PRs not covered on 31 Oct | 2 supported, 4 duplicates, 7 non-actionable, 1 unverifiable. With 31 Oct: 4 distinct defects among all 34. Zero model calls | Claude-assisted source assessment | [audit](../benchmarks/evaluations/security-reference-audit-20261114/README.md) |
| Pull Pilot vs plain Codex, all PRs, 2026-11-05 | All 106 AACR PRs; scored on the 103 the 2/3 Nov re-check completed; plain Codex with a plain prompt, read-only shell, no Pull Pilot code | Known bugs: Pull Pilot 72/441, plain Codex 79/441; security 12/34 vs 4/34; findings 115 vs 138 (64% vs 59% on a known issue); silent reviews 45 vs 28. Plain Codex completed all 106. Pull Pilot side not same-day. Model-free location proxy | Codex (`gpt-6.1-sol`) | [full comparison](../benchmarks/evaluations/plain-codex-full-20261105/README.md) |
| Pull Pilot vs plain Codex, first 20, 2026-11-05 | The first 20 PRs the 2026-11-03 re-check completed; plain Codex with a plain prompt, read-only shell, no Pull Pilot code | Known bugs: Pull Pilot 14/79, plain Codex 12/79; security 1/5 vs 0/5; findings 28 vs 35; silent reviews 8 vs 4. Pull Pilot side is the saved 3 Nov run, not same-day. Model-free location proxy | Codex (`gpt-6.1-sol`) | [comparison](../benchmarks/evaluations/plain-codex-20261105/README.md) |
| Alibaba AACR re-check finished, 2026-11-03 | The 31 PRs not attempted on 2026-11-02 plus its 4 failures; same reviewer, runner, model and settings; separate run joined by adding totals | 32 of 35 completed (Checkmate, laravel, langflow failed again the same way). Together with 2026-11-02: 103 of 106 completed; 72/441 defects (16.3%), 12/34 security. On the 84 PRs completed by both the 28 Oct run and the re-check: 53/338 defects vs 36/338, security 7/26 vs 2/26. Model-free location proxy; no AI or human judging | Codex (`gpt-6.1-sol`) | [completed re-check](../benchmarks/evaluations/aacr-recheck-completion-20261103/README.md) |
| Alibaba AACR re-check, 2026-11-02 | Same 106 PRs as 2026-10-28; reviewer `c27b9aa` with finding verification on; 75 attempted, 71 completed before the usage stop | On the 52 PRs both runs completed, location-matched real defects 30/193 (15.5%) vs 17/193 (8.8%); security 6/21 vs 2/21; silent reviews 24 vs 26. All 71 completed: 49/296 defects, 11/29 security. Model-free location proxy; no AI or human judging | Codex (`gpt-6.1-sol`) | [re-check](../benchmarks/evaluations/aacr-recheck-20261102/README.md) |
| Missing-code follow-up, run 2026-11-02 | Same 20 cases and unchanged reviewer at `7ca709f`; more connecting code supplied in four bug/fix pairs; inputs rebuilt from pinned sources, all 20 visibility records matched | Strict expected targets: 8 of 10 confirmed (was 6). 1 found and verified, then discarded by whole-review evidence validation (fixed in `c27b9aa`; live re-run at the fix confirms it, fixed control silent). 1 related only (proxy credential risk). No warnings on 10 fixed controls. 19 of 20 reviews completed; 31 model sessions. AI-assisted target comparison | Codex (`gpt-6.1-sol`) | [follow-up results](../benchmarks/evaluations/paired-context-followup-20261031/README.md) |
| Fresh public-fix paired baseline, 2026-10-31 | Ten locally unused-by-checked-PR-identity merged fixes: ten reverse-fix bug reconstructions and ten forward fixed controls; unchanged reviewer at `7ca709f` | All 20 complete. Eight buggy changes had confirmed supported findings; two only possible. Strict expected consequences: six confirmed, two possible, two not explicitly reported despite related valid findings. No warnings on ten fixed controls. Thirty model sessions; twenty groups replayed offline | Codex (`gpt-6.1-sol`) | [balanced baseline](../benchmarks/evaluations/fresh-pr-pairs-20261031/README.md) |
| Current-version targeted retest, 2026-10-31 | The exact original Cline nonce-reuse and WaveTerm token-logging PR snapshots; commit `c78059f`, rules on, finding verification on | Both target occurrences reported and confirmed by the product verifier. Four groups completed; seven model sessions; four groups reproduced offline. One observation per case, no general recall or precision claim | Codex (`gpt-6.1-sol`) | [current results](../benchmarks/evaluations/current-version-two-case-20261031/README.md) |
| Historical missed-reference source audit, 2026-10-31 | 20 unmatched security references from 14 PRs in the older completed-review cohort | Two supported distinct occurrences, two duplicates, eleven non-actionable claims, five unresolved. Zero new model calls. The two supported targets were subsequently detected in the separate current-version retest above | Codex-assisted source assessment | [audit](missed-defect-audit-20261031.md) |
| Historical Alibaba AACR-Bench, 2026-10-28 | 86 completed real public pull requests, reference comments from Alibaba's dataset | Matched 32 of 587 reference comments in the completed cohort (5.5%); the full dataset has 1,506 comments. Found 31 of 360 reference defects (8.6%); 9 of 58 human-written defects (15.5%); 0 of 26 security references. 41 of 86 reviews were silent. Of its own findings, 56 of 59 judged valid, and 28 were real defects the answer key lacked | Codex | [historical recall analysis](review-quality-recall-20261028.md) |
| Real pull requests, 2026-10-29 | 8 real open-source PRs, before and after the latest fixes | Both versions found 3 of 6 supported defects; 0 incorrect comments; 1 review failed in each | Codex (`gpt-6.1-sol`) | [evaluation](real-pr-recall-evaluation-20261029.md) |
| Planted-bug domains, 2026-10-18 | 97 cases: 50 changes with a planted bug, 47 correct controls | Found 49 of 50 bugs; 7 unsupported warnings, 5 of them on product-domain controls; 2 extra valid defects | Groq `gpt-oss-120b` | [evaluation](review-quality-evaluation-20261018.md) |
| Payments, 2026-10-27 | 20 payment cases: 10 bugs, 10 correct controls | Found 10 of 10 bugs; no comments on the correct controls | Claude Code (`claude-sonnet-5-5`) | [run](../benchmarks/results/claude-code-payments-20261027/README.md) |
| Extra search pass, 2026-10-28 | 10 labelled bugs, 5 correct controls | Found 10 of 10 with and without the extra pass; no false comments on controls | Codex (`gpt-6.1-sol`) | [comparison](../benchmarks/evaluations/additional-review-20261028/README.md) |
| Against Alibaba Open Code Review, 2026-10-22 | Same 6 small paired cases, same model for both tools | Both found all 3 bugs they reached; neither made an unsupported defect claim. Pull Pilot finished 4 of 6, Alibaba's tool 5 of 6, both stopped by Gemini rate limits | Gemini `gemini-2.5-flash` | [pilot](alibaba-comparison-plan.md#results) |

## Not measured yet

- **The 17 November recall change.** Reviewer commit `7746cc8` adds recall checks, a verified candidate pass
  and a per-hunk work record, and `e5ee8a0` shortens the labels on changed lines. No live run has been made at
  either commit; the 16 November numbers above describe the reviewer before them.
- **The 17 November cost changes.** `6f12290` sends only context related to the change and `34b60b3` reviews
  up to 24 KiB / 10 files per group. Offline on the same 58 PRs, prompt bytes are 35% lower than at `8dfaaf3`
  (77 groups instead of 102). Tokens and detection at these commits are not measured. See the
  [handoff](../benchmarks/aacr/HANDOFF.md).
- **Pull Pilot's own Claude Code delegation mode.** A runner exists (`npm run benchmark:aacr:pullpilot-delegate`,
  commit `fafa3bb`); it has not been run, so there is no like-for-like result against OCR's delegation mode.
- **The other 48 PRs of the OCR comparison**, and any human or AI judging of either tool's findings.
- **No comparison with Claude Code on its own.** Plain Codex was compared on
  5 November; Claude Code and a false-warning check on fixed versions are still needed.
- **No CodeRabbit comparison.** A runner exists, but no account has been used.
- **No false-warning rate on real pull requests.** The public dataset only has
  pull requests with known problems. The new paired baseline supplies ten fixed
  selected-source controls, but does not establish a representative clean-PR
  false-warning rate.
- **No independent human check.** All judging so far is AI-assisted.
- **Runs are not comparable to each other.** They use different models, datasets
  and dates, so do not add them up or rank models from this table.

## How to rerun

The commands, datasets and cost notes are in the
[benchmark guide](../benchmarks/README.md) and the
[AACR-Bench guide](../benchmarks/aacr/README.md). Add a row here when a new run
finishes, with a link to its report, and keep failed and partial runs in it.
