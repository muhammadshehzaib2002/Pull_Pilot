# Security-fix set, Phase 2 re-test - Pull Pilot after the security changes (21 November 2026)

**Counting possible findings, Pull Pilot now names 48 of the 54 tuning bugs as security issues, up from 45, and
OCR's Phase 1 figure is 46. Counting confirmed findings only, which are what becomes inline PR comments, it fell
from 42 to 38.** The stricter rejection rule made the verifier more cautious overall: undecided findings rose from
9 to 19, so some bugs it used to confirm are now only "worth a look". Tuning bugs only; one run each.

## What changed (commit `3c5882b`)

1. A SECURITY finding the verifier rejects is kept as possible, with the dispute as its uncertainty.
2. The verifier may reject a SECURITY finding only with source showing the input is blocked on that path.
3. The first pass checks deleted or loosened guards, labels them SECURITY and names the weakness class.

## Run

Pull Pilot only, same 54 tuning bug cases, `claude-sonnet-5-5`, Claude Code 2.1.322, fixed context with finding
verification, at commit `a434054` (reviewer code as `3c5882b`). `node benchmarks/security-fixes/compare.cjs run
--eval benchmarks/evaluations/security-fixes-phase2-retest-20261121 --tools pullpilot`. It stopped once at the
5-hour limit (21 Nov, 03:20) and continued at 08:00. The case cut off by that limit (GHSA-44f4-gvwj-6qg3) is not
replayed by design, so it was reviewed in a separate run
([`pullpilot-claude-run-retry-44f4.json`](state/pullpilot-claude-run-retry-44f4.json)).
[`pullpilot-scoring-view.json`](state/pullpilot-scoring-view.json) combines the two for scoring only; the run
files are the receipts. Phase 1 results are in [security-fixes-phase1-20261121](../security-fixes-phase1-20261121/README.md).

## Results

[score.json](score.json); location proxy and the security-text test, as in Phase 1.

| | After | Before (Phase 1) | OCR (Phase 1) |
| --- | ---: | ---: | ---: |
| Bugs located | 52 / 54 | 51 / 54 | 54 / 54 |
| **Located by a security finding** | **48 / 54** | 45 / 54 | 46 / 54 |
| Easy cases / other cases, as security | 16/16, 32/38 | 14/16, 31/38 | 16/16, 30/38 |
| Findings (security) | 89 (76) | 88 (70) | 117 (73) |
| Possible ("worth a look") findings | 19 | 9 | - |
| **Confirmed findings only: located / as security** | 42 / **38** | 47 / **42** | - |
| Verifier: confirmed / rejected / undecided | 68 / 1 / 19 | 79 / 3 / 9 | - |
| Input tokens | 2,247k | 2,214k | 1,370k |

- **Recovered:** russh unbounded allocation (now confirmed, labelled SECURITY), soupsieve ReDoS (confirmed,
  labelled), h3 path traversal and Craft Commerce negative payment (both possible only).
- **Still missed:** AVideo missing authorization (no candidate raised, as before).
- **Lost by wording only:** Steeltoe Eureka (GHSA-hr73): the same finding at the same line, filed as CORRECTNESS
  without a security term.
- The new keep-disputed rule never fired (0 rejected SECURITY findings); the gain came from the verifier answering
  "undecided" instead of "rejected", and from the first pass labelling.

## Reading it

Possible findings appear in the review summary as "worth a look", not as inline comments. So, on this measure,
the changes trade confirmed security comments for more visible-but-undecided ones. The stricter rejection rule
(change 2) is the likely cause: its wording pushes the verifier toward "undecided" for all candidates, not only
rejected ones. One run per version; differences of a few bugs are within run-to-run variation.

## Limits

As in Phase 1: tuning bugs only, no fixed controls (false warnings unmeasured), location proxy and text test,
reversed fixes are easier than real vulnerable changes, and the prompt changes were written after reading these
same bugs, so this is not a held-out result.
