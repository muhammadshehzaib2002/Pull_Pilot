# Security-fix set, Phase 1 - Pull Pilot vs Alibaba OCR on the 54 tuning bugs (21 November 2026)

**Both tools commented at almost every reintroduced vulnerability; on the stricter measure, a security finding at
the bug, they are level: Pull Pilot 45 of 54, OCR 46 of 54.** Pull Pilot pointed at 51 of 54 bugs and OCR at 54.
Pull Pilot's three complete misses are its weakness: in two, its first pass raised the real bug and its own verifier
rejected it. These are tuning bugs, not the holdout, and reversed fixes are easier than real vulnerable changes.

## Setup

| | Pull Pilot | Alibaba Open Code Review |
| --- | --- | --- |
| How it reviews | Fixed context through the Claude Code adapter ([claude.cjs](../../aacr/claude.cjs)), finding verification on | OCR v1.13.3 in its Claude Code delegation mode ([ocr-delegate-claude.cjs](../../aacr/ocr-delegate-claude.cjs)) |
| Model / Claude Code | `claude-sonnet-5-5` / 2.1.322, subscription sign-in | same |
| Pull Pilot code | branch commit `4c39427` (implementation hash `4f87b227...`) | - |
| Cases | the 54 tuning bug cases of [security-fix set v1](../security-fixes-set-20261120/README.md), languages interleaved | same |

Run with `node benchmarks/security-fixes/compare.cjs run` ([runner](../../security-fixes/compare.cjs)): batches of 3
cases alternate between the tools, with a Claude usage check before each batch. The review workspace for OCR is a
fresh repository with two neutral commits, so the upstream fix is not reachable. The fixed controls were not run, so
false warnings are not measured. Weekly Claude usage went from 31% to 38%, and the 5-hour window from 5% to 74%.

## Results

Score with `node benchmarks/security-fixes/compare.cjs score` ([score.json](score.json)); location proxy (same
file, within 3 lines of a reversed fix hunk).

| | Pull Pilot | OCR |
| --- | ---: | ---: |
| Bugs located | 51 / 54 | 54 / 54 |
| **Located by a security finding** | **45 / 54** | **46 / 54** |
| Easy cases (removed code names a security term), as security | 14 / 16 | 16 / 16 |
| Other cases, as security | 31 / 38 | 30 / 38 |
| Findings (security) | 88 (70) | 117 (73) |
| Security findings away from the bug | 0 | 1 |
| Input tokens, all requests | 2,214k | 1,370k |
| Output tokens | 122k | 39k |

By language (as security, Pull Pilot / OCR, of 6 each): C/C++ 4/4, C# 6/5, Go 6/5, Java/Kotlin 6/6, JS/TS 5/6,
PHP 4/6, Python 4/5, Ruby 6/5, Rust 4/4.

"Security finding" is the scorer's text test (label SECURITY or a security term in the finding), applied the same
way to both tools. It under-counts accurate findings that use other words: Pull Pilot's ReDoS finding (soupsieve,
"unbounded ... backtracking") and negative payment amount (Craft Commerce) located the bug but did not match.

## Where the tools differ

- **Pull Pilot silent, OCR found it (3):** AVideo missing authorization on `plugins.json.php` (GHSA-xr49-f4rh-qcjf,
  no candidate raised), h3 percent-encoded path traversal (GHSA-wr4h-v87w-p3r7, an easy case) and russh unbounded
  allocation (GHSA-9wfm-jcj8-jfv9). In the last two the first pass raised a candidate and the verifier rejected it.
  The verifier rejected 3 of 91 candidates in the whole run; 2 of the 3 were these real bugs.
- **Pull Pilot as security, OCR not (4):** GHSA-6mcf-g667-w3qv, GHSA-464h-4j8h-q5mf, GHSA-48m6-486p-9j8p,
  GHSA-2jc5-xhx8-qj6h.
- **Neither as security (4):** NEMU RVV decoder (both described the illegal-instruction decoding as a correctness
  bug), uutils `tr` character classes (both found it; it is a POSIX-conformance fix), Open Babel overlapping
  `memcpy` (both found it; the wording did not match the text test), and Kedro-Datasets CVE-2026-35492.
- **Set defect:** the Kedro-Datasets case's source change is only a package version line, so it does not contain
  the path-traversal fix. Both tools correctly flagged the version going backwards. Drop or rebuild this case
  before the next version of the set; it does not change the comparison.

## What to fix first (Phase 2, tuning bugs only)

1. Keep security candidates the verifier cannot disprove as "possible" instead of dropping them; this alone
   would have recovered 2 of the 3 misses.
2. A security pass for small diffs that remove a guard (authorization checks, path normalisation, allocation
   limits): the AVideo miss raised no candidate at all.
3. Name the weakness class in security findings (ReDoS, out-of-bounds write, missing authorization), which
   also makes them easier to triage.

## Limits

- Tuning bugs only; the 18 holdout bugs and all 72 fixed controls are unrun, so this is not a final ranking and
  says nothing about false warnings.
- Location proxy and text test, not a semantic judgment of each finding against its advisory.
- One run per tool; the gap between 45 and 46 is within run-to-run variation.
- Reversed fixes are easier than real vulnerability-introducing changes; both scores are upper bounds.
- The setups differ: OCR's Claude session reads the repository with tools (126 tool calls in total), while Pull
  Pilot receives fixed context.
