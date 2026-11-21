# Security-fix set v1 - 20 November 2026

**72 real security bugs from public 2026 advisories, 8 in each of 9 languages, each with a fixed control.** The
AACR security set has only 6 real bugs, too few to rank tools. This set is twelve times larger and holds 18 real
bugs in its holdout. It was built without model calls; only public advisory data and public Git objects were
downloaded.

## How it was built

1. **Advisories.** The OSV archives for Go, PyPI, npm, Maven, Packagist, crates.io, NuGet, RubyGems and GIT (CVE
   records for projects outside package registries, mostly C and C++) were filtered by
   [`collect-osv.cjs`](../../security-fixes/collect-osv.cjs): published in 2026, not withdrawn, GitHub-reviewed
   where applicable, and naming exactly one GitHub fix commit. 18,173 records passed (11,298 distinct fix commits).
   Recent advisories make it less likely that a model memorised the fix.
2. **Pairs.** [`build-pairs.cjs`](../../security-fixes/build-pairs.cjs) took candidates in a fixed hash order,
   one per repository, at most two failed tries per repository, until each language had 8. A fix qualified when
   it had one parent commit, 1-6 changed source files in one language, 2-300 changed source lines, and nothing
   besides source, tests and docs. 72 of 173 attempts qualified; most others also changed configuration,
   templates or build files (55), had several parents (10) or had no license file (9).
3. **Cases.** For each fix, the fixed version F' is the parent commit plus the fix's source changes only:
   - **Bug case:** F' to parent, which is the fix reversed and the vulnerability reintroduced.
   - **Fixed control:** parent to F', which is the fix applied. A security warning here is a candidate false warning.

   Tests and changelogs are withheld because they would name the bug. For 51 fixes F' is a local commit; for the
   other 21 it is the upstream fix commit itself.
4. **Answer key.** The bug case's references are the head-side lines of each reversed hunk, counted as one real
   bug. They are kept in the local `dataset.json`, never in a review input.
5. **Set and runs.** [`make-set.cjs`](../../security-fixes/make-set.cjs) writes
   [`security-fix-set.v1.json`](../../security-fixes/security-fix-set.v1.json) (scored by
   [`security-score.cjs`](../../aacr/security-score.cjs) with `--dataset .benchmark-datasets/security-fixes/dataset.json`),
   [`prepared-lock.v1.json`](../../security-fixes/prepared-lock.v1.json) and the runners' preparation file.
   [`pairs.v1.json`](../../security-fixes/pairs.v1.json) records every attempt, pair, commit and snapshot hash, and
   the hashes of the downloaded archives.

## The set

| | Count |
| --- | ---: |
| Real bugs (bug cases) | 72 |
| Fixed controls | 72 |
| Per language: C/C++, C#, Go, Java/Kotlin, JS/TS, PHP, Python, Ruby, Rust | 8 each |
| Tuning / holdout bugs | 54 / 18 (2 per language held back) |
| Removed code names a security term ("easy") | 23 (16 tuning, 7 holdout) |
| Changed source lines, median / largest | 25 / 174 |
| Advisories published | January to November 2026 |

Most common weaknesses: path traversal (CWE-22, 10), server-side request forgery (CWE-918, 5), information exposure
(CWE-200, 5), missing authorization (CWE-862, 5), cross-site scripting (CWE-79, 5), unbounded resource use
(CWE-770, 5), incorrect authorization (CWE-863, 4) and out-of-bounds write (CWE-787, 4).

## Checks done

- All 144 snapshots pass the snapshot validator; no bug-case diff contains a test, doc or other non-source file;
  every bug case has at least one reference; each pair's two cases change the same paths.
- The fixed-context Claude runner plans all 144 cases from this store without model calls
  (`benchmarks/aacr/codex.cjs` now also accepts the `direct-range-security-fix` comparison recipe).
- A Claude Code mode workspace was built offline for a locally committed bug case: two neutral commits, and the
  diff is exactly the reversed source change.
- 9 tests cover the advisory filter, screening, answer-key ranges, the source-only fix commit and the set.

## Limits

- **Reversed fixes are easier than real vulnerability-introducing changes.** The diff shows a check or
  validation being deleted. 23 cases also delete code naming a security term. Report easy and other cases
  separately; a score here is an upper bound on what a reviewer would catch in a real pull request.
- The answer key locates the bug by the reversed hunks (±3 lines). That is a location proxy: a finding there may
  describe something else, and judging findings against the advisory is still needed.
- **One case is excluded from scoring.** Kedro-Datasets CVE-2026-35492 is a set defect: its source change is only a
  package version line, so it does not contain the path-traversal fix. It and its fixed control stay in the set files
  and are left out of every count by [`exclusions.v1.json`](../../security-fixes/exclusions.v1.json) (applied by
  `compare.cjs score` by default, `--exclude` for `security-score.cjs`); the score lists them under `excluded`.
  Tuning scores from 22 November 2026 on are out of 53 bugs, earlier ones out of 54.
- A fixed control is the fix applied to the selected code only. Other real defects there are possible; security
  findings on controls are candidates to judge, not proven false.
- Advisories were not checked by a person. A few may describe hardening rather than an exploitable defect.
- Publication in 2026 lowers, but does not rule out, a model having seen the fix.

## How to rebuild

```sh
# download https://osv-vulnerabilities.storage.googleapis.com/<ecosystem>/all.zip into .benchmark-datasets/security-fixes/osv-downloads
# for each archive: unzip into a fresh directory, then
node benchmarks/security-fixes/collect-osv.cjs --dir <unzipped> --ecosystem <ecosystem> --since 2026-01-01 --out .benchmark-datasets/security-fixes/candidates.jsonl
node benchmarks/security-fixes/build-pairs.cjs --candidates .benchmark-datasets/security-fixes/candidates.jsonl --per-language 8 --max-attempts 600
node benchmarks/security-fixes/make-set.cjs --out benchmarks/security-fixes/security-fix-set.v1.json --lock-out benchmarks/security-fixes/prepared-lock.v1.json
```

OSV archives change daily; `pairs.v1.json` records the hashes of the ones used. To review the set, point a runner
at `--store .benchmark-datasets/security-fixes` (fixed-context) or `--lock benchmarks/security-fixes/prepared-lock.v1.json
--prepared-store .benchmark-datasets/security-fixes` (Claude Code mode).
