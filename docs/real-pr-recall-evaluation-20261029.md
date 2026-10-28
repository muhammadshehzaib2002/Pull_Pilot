# Frozen real-PR evaluation of the latest review fixes

This is a capped development comparison of the security checklist and
"worth a look" behavior, not a claim that production accuracy has improved.
The panel and recipe were frozen before any new review predictions.

## Frozen protocol

- Baseline: `3585739340cd02f23bcecdc194fdaf37f4fbf245`, immediately before the
  latest security/possible-findings change.
- Candidate: `1eaaac5d8eea24c9b9a3a8299b975322c61d5ba8`.
- Source: the existing checksum-pinned Alibaba AACR-Bench dataset and saved
  original-direction PR snapshots. No current repository content substitutes
  for missing historical source. Third-party source is read as text, not executed.
- Eight PRs: six with security references and distinct languages/repositories,
  one previously silent non-security PR, and one non-security PR with a human
  defect reference. Selection uses `sha256("recall-pilot-v1:" + caseId)` order.
  Only previously completed PRs fitting one complete review group are eligible
  (56 eligible from 106 frozen snapshots).
- Panel: mpv, Cline, Ollama, ASP.NET Core, Spring AI Alibaba, RagFlow, vLLM,
  browser-use. Their answer keys contain 42 reference comments, including ten
  security references and six human-written defect references. References are
  not assumed correct or distinct.
- Same `gpt-6.1-sol`, Codex CLI `0.164.0-alpha.11.1`, medium reasoning, source,
  context, language guidance and verification for both variants. Variant order
  alternates across PRs. The extra defect-search pass is off in both variants.
- **44 sessions total**, including both review variants and judging; stop before
  either account window is 80% used. Existing ChatGPT sign-in only, stripped API
  credentials, no API fallback, no credit purchases or account changes. Uncertain
  requests are never automatically repeated.
- Separate adjudication after every review prediction is frozen. Candidate
  origins are hidden and shuffled. The judge assesses every reported finding
  and every reference, including references in silent PRs. Decisive judgments
  require exact source citations checked locally. References can be refuted,
  unverifiable, or duplicates of an earlier reference for the same occurrence.
- Report confirmed and possible findings separately, missed-reference counts,
  audited distinct defects/security defects, incorrect comments, silent reviews,
  failures/unattempted cases, elapsed time, sessions and reported token usage.
  Recall comparisons use the same paired complete and judged PR denominator.

Plan SHA-256:
`cd8a8a25f5f2589546df8e42d5206c32862386b44a3ca4c690361743f5eb308c`.
Runner contract SHA-256:
`642ecee54c1eb1910d1fd28021b132aa85794ab233ec30845a2423b009beff0e`.

## Reproduce and inspect

The reusable runner is [`benchmarks/aacr/recall-pilot.cjs`](../benchmarks/aacr/recall-pilot.cjs).
Private source, plans, checkpoints, raw outputs and allowance snapshots stay in
the Git-ignored `.benchmark-runs/recall-real-pr-20261029-v1/` directory. The
historical run and input store must be privately restored on another machine.

Prepare a fresh directory with `benchmarks/backend-snapshot.cjs`, once for each
pinned commit, naming its children `baseline-backend` and `candidate-backend`.
The installed dependency lock must match both source versions. Then:

```powershell
node benchmarks/aacr/recall-pilot.cjs --mode plan --out .benchmark-runs/<fresh-run>
node benchmarks/aacr/recall-pilot.cjs --mode live --out .benchmark-runs/<fresh-run> --codex <absolute-codex.exe>
```

The live command refuses an already-started run; it is not a retry command.
The initial run stopped when the read-only allowance lookup was unavailable.
Six judgments had completed; no model session had been dispatched for either
remaining PR. After a fresh successful allowance check, `recall-continue.cjs`
completed only those two judgments. The stopped parent is unchanged. Its failed
lookup receipt, parent hash, all review results and all 31 prior model-session
receipts remain preserved in the continuation provenance. There were no review
reruns, no uncertain-session replays and 33 total sessions, below the original cap.

The authoritative combined file is `continued-run.private.json`. Regenerate its
sanitized reports and saved-answer replay without inference:

```powershell
node benchmarks/aacr/recall-report.cjs --out .benchmark-runs/recall-real-pr-20261029-v1 --run-file continued-run.private.json --report-out benchmarks/evaluations/recall-real-pr-20261029
node benchmarks/aacr/recall-replay.cjs --out .benchmark-runs/recall-real-pr-20261029-v1 --run-file continued-run.private.json --report benchmarks/evaluations/recall-real-pr-20261029/replay.json
node benchmarks/aacr/recall-summary.cjs --report-dir benchmarks/evaluations/recall-real-pr-20261029
```

## Results

**The live comparison did not demonstrate an improvement from the latest fixes.**
All 16 planned reviews were attempted, and all eight PRs were adjudicated.
Each variant completed seven reviews and failed on the same Cline PR, so the
run remains `PARTIAL` rather than pretending every review succeeded.

| Metric | Before latest fixes | Latest fixes |
| --- | ---: | ---: |
| Supported reference defects found, across all eight planned PRs | 3/6 | 3/6 |
| Supported reference defects missed or undelivered | 3 | 3 |
| Supported distinct security reference defects found | 0/1 | 0/1 |
| Supported delivered comments, including additional valid issues | 4 | 3 |
| Incorrect delivered comments according to the judge | 0 | 0 |
| Failed reviews | 1 | 1 |
| Silent completed reviews | 3 | 4 |
| Worth-a-look candidates | 0 | 0 |
| Median completed review time | 35.5 s | 40.2 s |
| Review sessions (excluding judging) | 13 | 12 |
| Reported review input/output tokens | 421,357 / 6,321 | 383,952 / 5,784 |

The three missed supported reference defects were:

1. **Cline:** one nonce is reused across authentication attempts. Both draft/
   verification sequences failed on `reference-not-supplied`, so neither
   delivered a completed review. Saved draft/verifier answers remain available
   privately; this failure must not be counted as a clean review. Improve
   citation reliability without relaxing source validation.
2. **Ollama:** valid relative paths such as `./model.safetensors` are rejected
   before normalization. Both variants missed this behavior.
3. **ASP.NET Core:** a rented array is not returned if construction throws on
   a null purpose element, causing avoidable replacement allocations/GC work.
   Both variants missed the exceptional path; it is not a permanent memory leak.

The baseline additionally found a supported Ollama error-response regression
outside the reference key; the candidate was silent on it. This one observation
does not establish a systematic regression, but it prevents claiming improved
recall. Neither variant produced an uncertain candidate, so the live sample did
not exercise the worth-a-look path. Its functional behavior is covered by the
focused regression tests, not proved more useful by this sample.

The judge classified 31 of 42 references as non-actionable/incorrect (including
style and speculative advice), four as unverifiable, and seven as supported.
The seven supported comments describe six distinct defects after one judged
duplicate is merged. These classifications are provisional, not proof that the
upstream answers are wrong. Raw paired-complete reference matching remains
3/25 defect references and 0/7 security references for both versions; do not
compare the audited six-defect denominator with the historical 86-PR score.

Total usage, including eight judging sessions: **33 metered sessions**, **1,184,355
input tokens**, **25,457 output tokens**, with no unconfirmed usage sessions.
API dollar cost is unknown; all inference used the existing Codex subscription
with API-key fallback disabled. The temporary allowance-lookup stop consumed no
additional model session for the undispatched judgments.

All 16 saved review outcomes, including both failures, and all eight source-cited
judgments reproduced in an offline replay with zero model calls. Backend build
passed; 70 focused backend tests, 60 AACR tests (including report checks), and
eight subscription-transport tests passed.

The [sanitized report](../benchmarks/evaluations/recall-real-pr-20261029/README.md)
contains timing, usage, findings and provisional judgments. The
[all-planned summary](../benchmarks/evaluations/recall-real-pr-20261029/SUMMARY.md)
retains failed reviews in the delivery denominator. `reference-inventory.json`
contains categories and coordinates without raw answer text; `replay.json`
binds replay checks to the frozen plan and authoritative run hashes.

## Interpretation boundaries

This security-enriched panel was selected from previously inspected development
material. It is not an unused holdout or a representative sample of customer
PRs. There is one observation per version and PR, so model variability remains.
The judge uses the review model and sees the references; its assessments are
provisional, not independent human verification or official Alibaba scores.

The fixed-context adapter exercises the shared draft/verification pipeline. It
does not test hosted investigation, deterministic scanners, learned convention
discovery, queues or GitHub delivery. Language packs are held on in both variants
to match the historical adapter; that differs from the hosted default.
This positive-PR dataset has no clean controls: incorrect-comment counts are
measurable, but a clean-PR false-warning rate is not. Subscription tokens do not
establish an API dollar cost. Failed requests can have unknown usage.

The historical 86-PR score remains unchanged and must not be pooled with this
new before/after experiment. No production deployment accompanies the evaluation.
