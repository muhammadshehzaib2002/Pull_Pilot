# BenchProctor vetting report

Status: **vetting only. No Pull Pilot results exist yet.**
Date: 2026-11-29. Benchmark release inspected: `2026.11.22`,
commit `e0978291912ddbccfe5533b42b4d2dd3609ccf17`
(`https://github.com/TheAuditorTool/BenchProctor`).

This record does not change [the benchmark summary](benchmark-results.md) or
[current case status](../benchmarks/current-status.json). Those files record
Pull Pilot's scores. Nothing here has scored Pull Pilot.

Pilot results (240 cases, single-pass) are in [the pilot results report](benchproctor-pilot-results.md).

## 1. Why this exists

An unsolicited email from the benchmark's maintainer asked two questions:
whether reading related files (default since 1.3.0) changes how often Pull
Pilot catches bugs whose source and sink are in different files, and how the
false-warning rate on safe code is measured. Both match gaps already recorded
in `AGENTS.md`: a two-case retest does not establish full-cohort recall or a
clean-case false-warning rate.

The email is a promotion. It is not evidence about Pull Pilot. Treat the
benchmark as an unverified third-party dataset until checked.

## 2. What was done, in order

| # | Step | Result |
|---|------|--------|
| 1 | Shallow clone into an isolated scratchpad folder with git hooks disabled. | Succeeded. Checkout first stopped at 20% on Windows long paths; fixed with `core.longpaths` in the scratch clone only. |
| 2 | Listed the whole tree from git without running anything. | 27,545 files. Mostly source samples, CSV keys, JSON manifests, lockfiles. |
| 3 | Looked for executables and install hooks. | No `.exe`, `.dll`, `.jar`, `.bin`. The `.sh` files are benchmark samples. |
| 4 | Read `scripts/score_sarif.py` and `scripts/score_apps.py` as text. | Standard library only. No network calls, `eval`, subprocess, or key and environment reads. |
| 5 | Checked the license. | Genuine Apache-2.0. |
| 6 | Verified every file against the repo's own `SHASUMS256.txt`. | 27,529 match, 0 mismatched, 0 missing. |
| 7 | Parsed all 46 standalone answer keys. | 15,372 cases: 7,686 vulnerable and 7,686 safe. Matches the email. No duplicate case names. |
| 8 | Matched answer-key rows to test files. | All match. The scripted check flagged 6 Java folders; that was a bug in the check's file-name matching, not in the repo. Java files exist (`BenchmarkTestNNNNN.java`). |
| 9 | Scanned all 27,530 files for text aimed at an AI reviewer. | 0 hits. |
| 10 | Checked whether test files leak their label. | 2 of 600 sampled files contain words like `unsafe`, probably the Rust keyword. No label comments seen. |
| 11 | Read 5 of 20 randomly picked cases by hand. | 4 clearly correct, 1 borderline (see 4). |

Nothing from the repository was installed, built or run. Scripts used for
checking live in the session scratchpad, not in this repository.

## 3. Perspective: security

- No sign of malicious code, binaries, hidden install steps or prompt-injection
  text in what was inspected.
- The risk that remains is running the repo. Do not install its dependencies or
  run its sample apps. The vulnerable samples are meant to be scanned only.
- `archive/` holds three older release zips (up to 22 MB). They were not
  extracted or inspected. The checksum check covers `Benchmarks/` only.
- Code reviewed by Pull Pilot goes to the model provider. This is public code,
  so that is acceptable here.

## 4. Perspective: label quality

- Spot-checks so far: Flask XSS (`|safe`), Go command injection (`sh -c`),
  Ruby `eval` behind an allow-list, C path traversal behind a regex. All
  labels looked right.
- Borderline: PHP Laravel `BenchmarkTest00133`, labeled safe for null
  dereference. The first `selectOne(...)->text` is not null-checked, but PHP 8
  only warns there. The label is defensible, not clearly wrong.
- Sample size is small. 5 of 15,372 cases do not establish label accuracy. The
  maintainer says labels may contain errors. Any Pull Pilot "miss" must be read
  by a person before being counted against the product.

## 5. Perspective: what this does and does not show

Shown: the dataset is internally consistent, matches its description, is
unaltered since release, and shows no malicious content.

Not shown:
- Anything about Pull Pilot's recall or false-warning rate.
- Label accuracy beyond 5 sampled cases.
- The 368 two-service applications and their separate answer keys, which
  matter most for the related-files question. They were not examined beyond
  checksum and file-list checks.
- Whether results on this benchmark transfer to real pull requests.

## 6. Perspective: format gap

BenchProctor's scorer expects SARIF 2.1.0. Pull Pilot outputs text, JSON or
markdown. A converter from Pull Pilot's JSON findings to SARIF (file and line)
is needed before any scoring. No such converter exists yet.

## 7. Perspective: cost and process

- Every live scan uses the owner's Claude Pro allowance. Ask before each live
  run, and run once after changes are batched.
- The session cannot read the usage meter, so "stop at 90%" is not possible.
  Use fixed case counts instead.
- Proposed pilot: about 50 to 100 cases, both modes (default investigating and
  `--no-investigate`), mixed vulnerable and safe, plus some two-service apps.

## 8. Open items

1. Finish the other 15 spot-checks, and examine the application answer keys.
2. Write and offline-test the Pull Pilot JSON to SARIF converter (no model calls).
3. Get approval, then run the pilot.
4. If results are recorded, update the summary, case-status file and handoff
   notes together, linked to commit, model, configuration and report, as
   `AGENTS.md` requires. Label them as a BenchProctor sample, not full-cohort.
5. Optional: reply to the maintainer, and report any confirmed label errors.

## 9. Reproduce the vetting

1. Clone the repository into an empty folder away from this project and any
   keys. Disable git hooks.
2. Compare every file to `Benchmarks/SHASUMS256.txt`.
3. Count rows and vulnerable/safe labels in each `expectedresults-*.csv`.
4. Search all files for reviewer-directed text.
5. Hand-check a random sample of cases against their labels.
