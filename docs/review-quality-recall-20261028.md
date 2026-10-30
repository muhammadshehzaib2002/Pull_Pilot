# Review recall: why AACR scored 5.5%, and what changed

Source: the Codex AACR run (86 completed reviews) and its model-assisted
adjudication, re-scored against the pinned AACR answer key with
`npm run benchmark:aacr:categories`. Snapshot:
[`results/aacr-category-20261028`](../benchmarks/results/aacr-category-20261028/category-report.md).

**Historical report:** the 2026-10-31
[current-version retest](../benchmarks/evaluations/current-version-two-case-20261031/README.md)
reported and verified both audited Cline nonce-reuse and WaveTerm token-logging
targets. Use [current case status](../benchmarks/current-status.json) before
treating these older misses as current failures. The full-cohort scores below
are preserved and have not been replaced by the two-case result.

## What the 5.5% is made of

- 74% of the 1,506 reference comments were written by AI tools (GPT-5.2, Claude
  Sonnet, GLM, Qwen, Gemini, DeepSeek), not people. 42% are maintainability or
  readability advice, which Pull Pilot deliberately does not give. 239 overlap an
  earlier comment on the same lines.
- On defects only (code defect, security, performance) recall is 31/360 (8.6%);
  on human-written defects 9/58 (15.5%); on security 0/26.
- The main cause is silence: 41 of 86 reviews had no finding at all, averaging
  0.72 findings per review against 6.83 reference comments. When Pull Pilot did
  speak, 56 of 59 decided findings were valid, and 28 were real defects the
  answer key did not contain.

## The 26 missed security references

About half are generic hardening ("consider validating…", "current call site is
OK today"), which stays out of scope. An earlier coarse triage flagged thirteen
as potentially actionable; it was not a source-validated count of distinct
introduced defects. The [2026-10-31 audit](missed-defect-audit-20261031.md) of 20
unmatched references subsequently identified duplicates, pre-existing weaknesses,
unsupported claims and an ignored-file reference. Preserve the historical 0/26
matching result, but do not interpret it as 26 confirmed missed vulnerabilities
or treat the following coarse grouping as an audited defect denominator:

| Kind | Count |
| --- | ---: |
| Token or personal data written to logs or headers | 3 |
| SQL or command injection | 2 |
| Path checks without normalization or Windows separators | 2 |
| Size arithmetic that can wrap or overflow | 2 |
| Authorizing one tenant or resource, then using another | 1 |
| Nonce created once and reused | 1 (3 duplicate references) |
| Predictable randomness | 1 |

## Changes

1. **Worth a look.** The finding verifier used to fail a whole group when it
   could not decide one candidate, discarding confirmed findings too. Undecided
   candidates are now listed separately with the missing-evidence reason; see
   [finding verification](finding-verification.md). Delegated CLI prompts ask the
   coding agent for the same separate list.
2. **Security checks.** A short checklist of the seven kinds above is part of the
   review policy for hosted reviews, `review`, `delegate rules` and `scan`. Input
   crossing a trust boundary is treated as attacker-controlled, so a changed line
   introducing one of these is reportable without a full caller chain.
3. **Measurement.** Report defects-only and human-written-defects recall first,
   with silent-review counts; all-reference recall stays as a secondary number.

## Full-cohort measurement still pending

The AACR run predates finding verification, so worth-a-look cannot change its
score. The newer targeted two-case check is complete, but a fresh full AACR
cohort remains unmeasured. Compare defects-only matching, security matching and
silent reviews against this snapshot before claiming a full-cohort improvement.
