# AACR security set v1 - 20 November 2026

**All 53 AACR security references are now checked against the source. Only 6 are distinct real bugs.** This page
defines the test set used to measure Pull Pilot's security reviews from now on: the real bugs, a fixed
tuning/holdout split, and control PRs for counting false security warnings. No model calls were made.

## How it was built

1. **Remaining source audit.** The 11 PRs holding the last 19 undecided security references had failed
   preparation on 25 Oct (Git fetch timeouts and a blob limit). A plain retry on 20 Nov prepared all 11, so all
   31 security PRs can now be reviewed. The 19 references were audited against the frozen source with the same
   checks as the earlier audits: every verdict cites source lines whose hashes are verified. See the
   [audit](../security-reference-audit-20261120/README.md).
2. **Set.** [`security-set.v1.json`](../../aacr/security-set.v1.json), built by
   [`security-set.cjs`](../../aacr/security-set.cjs) from the 31 Oct, 14 Nov and 20 Nov audits. A real bug is a
   supported reference plus the duplicates that name it, counted once.
3. **Split.** PRs are grouped by whether they hold a real bug, ordered by `sha256(["aacr-security-split-v1", id])`,
   and every third one is held back. The split depends on no tool's results.
4. **Controls.** 15 prepared PRs with no security reference, one language at a time. A security finding there
   is a candidate false warning to judge, not proof of one: the references are not a complete list of bugs.
5. **Scoring.** [`security-score.cjs`](../../aacr/security-score.cjs) counts a real bug as found when a finding
   is in the same file within 3 lines of any of its references. A finding counts as security-related when the
   tool labels it so or its text names a security term, the same rule for every tool. Security findings that
   match no real or unverifiable reference are listed for judging.
6. **Runs.** [`prepared-lock.security-v1.json`](../../aacr/prepared-lock.security-v1.json) holds the 31 PRs and
   15 controls for the review runners' `--lock` option.

## The set

| | Count |
| --- | ---: |
| Security references | 53 (17 written by people) |
| PRs holding them / runnable | 31 / 31 |
| Real bugs (supported, duplicates merged) | **6** |
| Duplicates | 7 |
| Unverifiable | 6 |
| Not actionable | 34 |
| Tuning / holdout PRs | 22 / 9 |
| Control PRs | 15 |

| Real bug | Language | Split |
| --- | --- | --- |
| Cline: authentication nonce reused for the service's lifetime | TypeScript | tuning |
| Appwrite: API domain no longer denied when a console domain is set | PHP | tuning |
| WaveTerm #1755: swap token written to a debug log | Go | tuning |
| WaveTerm (later PR): swap token logged at five places | Go | holdout |
| LVGL #8689: grid descriptor array one element too small, heap overflow on every multi-token value | C | tuning |
| LVGL #8689: span text binding keeps a raw span pointer, use-after-free after the span is deleted | C | tuning |

The two LVGL bugs are new on 20 Nov; the other four were found by the earlier audits.

## Earlier runs on this set (historical)

No saved run covers all 31 PRs, so these are not comparable with each other and are not a ranking. Each column
covers only the PRs that run completed. Scores are in [historical-score.json](historical-score.json).

| | Pull Pilot, 16 Nov | Alibaba OCR, 16 Nov | Plain Codex, 5 Nov |
| --- | --- | --- | --- |
| Security PRs / controls completed | 13 / 6 | 16 / 6 | 20 / 15 |
| Real bugs found | 0 of 1 | 2 of 3 | 1 of 4 |
| Unverifiable located | 1 of 5 | 3 of 6 | 1 of 6 |
| Not-actionable references located | 1 of 10 | 4 of 13 | 2 of 18 |
| Security findings with no real or unverifiable match | 3 | 6 | 9 |
| Security findings on controls | 1 | 3 | 1 |

All four earlier real bugs were caught by Pull Pilot in targeted retests (31 Oct and
[14 Nov](../security-rerun-20261114/README.md)), with different settings from the 16 Nov run. No run has
reviewed the two LVGL PRs.

## Limits

- **Six real bugs is too few to rank tools.** One bug changes a score by about 17 points. The holdout has a single
  real bug, a WaveTerm token log close to one in the tuning group, so it cannot confirm a gain on its own. A
  larger security set, for example from public CVE fix commits, is needed before claiming a lead.
- The audits are agent-assisted source inspection with no independent human validation. Citations are checked
  for presence in the frozen source, not for semantic correctness.
- Location matching is a proxy. A finding near a real bug may describe something else.
- The security-term rule is crude: it misses security findings phrased without those terms and catches some
  that are not about security. Its hits are a list to judge, not a false-warning rate.

## How to rebuild

```sh
node benchmarks/aacr/security-reference-audit.cjs remaining --annotations benchmarks/aacr/security-reference-audit-20261120.json --out <fresh dir>
node benchmarks/aacr/security-set.cjs \
  --decisions benchmarks/aacr/missed-defect-audit-20261031.json,benchmarks/aacr/security-reference-audit-20261114.json,benchmarks/aacr/security-reference-audit-20261120.json \
  --out <set.json> --lock-out <lock.json>
node benchmarks/aacr/security-score.cjs --set benchmarks/aacr/security-set.v1.json --runs name=run.json,... [--split tuning]
```

The first command needs the 11 PRs prepared (`node benchmarks/aacr/prepare.cjs --case <id> --limit 1
--concurrency 1 --retry-reasons GIT_FETCH_TIMEOUT,REVIEW_BLOB_LIMIT`, after backing up
`.benchmark-datasets/aacr/preparation.json` and `lock.json`). To read the source of a reference,
`node benchmarks/aacr/audit-source.cjs show --case <id>`.
