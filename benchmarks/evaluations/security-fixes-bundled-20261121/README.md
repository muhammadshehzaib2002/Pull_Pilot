# Security-fix set, bundled run - tuning bugs with their fixed versions (21 November 2026)

**First measurement of false warnings. Pull Pilot gave a security warning on 7 of the 54 fixed versions. Read
against the source, 2 of those 7 are false alarms, both posted only as "Please check"; the other 5 point at real
or plausible gaps left in the fix, or describe the change correctly but are minor. On the 54 bugs, the
measure that matches what authors see (a security comment posted inline at the bug) is 43/54, against 47 in the
re-test and 45 in Phase 1: within run-to-run variation, with every loss a labelling difference on a bug that was
still found.** Tuning bugs only; one run.

## Run

Pull Pilot only, `claude-sonnet-5-5`, Claude Code 2.1.322, fixed context with finding verification, at commit
`948dd75`. Reviewer as of `13ec693` (stricter rejection rule reverted in `a1147d9`; removed-guard check and
keep-disputed-security kept; undecided security findings posted inline as "Please check"). Each of the 54 tuning
bugs was followed by its fixed version (108 cases):
`node benchmarks/security-fixes/compare.cjs run --eval benchmarks/evaluations/security-fixes-bundled-20261121 --tools pullpilot --split tuning --controls true`.
Ran 14:50 to 15:23 Pakistan time without a stop; nothing was cut off by the usage limit. Weekly usage went from
46% to 54%. Every verifier decision is saved in [the run file](state/pullpilot-claude-run.json)
(`verificationDecisions`).

## Results

[score.json](score.json): location proxy and the security-text test, as in Phase 1. "Inline" means confirmed
findings plus undecided SECURITY findings, which is what is now posted on the code.

| | This run | Re-test | Phase 1 |
| --- | ---: | ---: | ---: |
| Bugs located (any finding) | 52 / 54 | 52 / 54 | 51 / 54 |
| Located by a security finding (any) | 44 / 54 | 48 / 54 | 45 / 54 |
| **Located by a security finding posted inline** | **43 / 54** | 47 / 54 | 45 / 54 |
| Confirmed findings only, as security | 34 / 54 | 38 / 54 | 42 / 54 |
| Easy cases / other cases, as security | 15/16, 29/38 | 16/16, 32/38 | 14/16, 31/38 |
| Undecided findings on bugs | 16 (14 SECURITY) | 19 | 9 |
| Verifier on bugs: confirmed / rejected / undecided | 75 / 2 / 16 | 68 / 1 / 19 | 79 / 3 / 9 |
| **Fixed versions with a security warning (firm)** | **7 / 54 (3)** | not run | not run |
| Fixed versions with any finding | 13 / 54 | not run | not run |
| Input tokens: bugs / fixed versions | 2,453k / 1,836k | 2,247k / - | 2,214k / - |

- **Lost against the re-test, all by labelling:** soupsieve ReDoS (filed PERFORMANCE), Open WebUI folder cycle
  (GHSA-8r35, filed BUG with no security term), gitoxide empty-packet panic (GHSA-2vh6, BUG), russh unbounded
  allocation (GHSA-9wfm, CORRECTNESS). Each was still located with a correct explanation and confirmed by the
  verifier. Nothing was gained.
- **Not located:** AVideo (GHSA-xr49, needs a second file, as before) and Kedro (CVE-2026-35492, a version-line
  set defect).
- **What the verifier dropped:** 2 candidates, both on Steeltoe (GHSA-hr73). With them added back
  (`--with-dropped true`) the score is 45/54; the verifier is not what holds the score down.
- Undoing the stricter rejection rule did not bring confirmations back (34, against 42 in Phase 1). How many
  findings the verifier leaves undecided varies a lot between runs; one run cannot separate a cause from noise.

## The 7 fixed versions with a security warning, read against the source

Judged by reading each fixed commit's code, not by the maintainers; [judgments](control-judgments.json).

| Fixed version | Warning | Verdict |
| --- | --- | --- |
| SiYuan GHSA-6mcf (2 findings, firm) | The fix deletes the gallery and kanban cover-content filtering | **Correct.** The fixed commit no longer filters `CoverContent` anywhere |
| pyLoad GHSA-2wvg (Please check) | SSRF check bypassable by a redirect or DNS rebinding | **Real gap.** pycurl follows up to 10 redirects by default; only the first host is checked |
| koel GHSA-6p96 (2, Please check) | SSRF guard checks only the first URL | **Real gap.** `fopen` follows redirects by default; the podcast fetch uses a default Guzzle client |
| HtmlSanitizer GHSA-464h (firm BUG + Please check) | Escaped-name declarations lost; decoded value re-parsed as CSS text | **Correct bug, not security** (it removes more), and a **plausible** CSS injection: decoded text now goes through `CssText` instead of `SetProperty` |
| SkyWalking GHSA-27h3 (firm) | Nested settings under a secret-named key are no longer masked | **Correct but minor**: a real narrowing of the old masking |
| AVideo GHSA-xr49 (Please check) | Redaction may not apply if `getAll()` returns objects | **False alarm.** `getAll()` returns arrays, so the fix is right |
| Fluentd GHSA-2jc5 (Please check) | `read` with no length reads the whole body first | **False alarm.** The body is a stream; `read` returns one chunk at a time |

So, of 54 fixed versions, 2 drew a clear false security alarm, and both were "Please check", not firm findings.
All 3 firm warnings describe the code correctly. The HtmlSanitizer BUG finding is counted as security only
because the text test matches "sanitiz".

## Limits

Tuning bugs and their fixed versions only, one run, location proxy and text test. The judgments above are my
reading of the source, not an independent review, and the "real gap" warnings were not exploited. A warning on a
fixed version is not automatically a false alarm, so the raw "7 of 54" overstates false warnings. The holdout
(18 bugs) is still unrun; it is the only result that is not tuned on these bugs.
