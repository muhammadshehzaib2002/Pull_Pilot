# Security review improvement plan (written 2026-11-21)

**How to use this plan:** make all the changes below first, checking each one only with unit tests and with the
saved benchmark runs (no model calls). Then run the benchmark **once** at the end. Do not run the reviewer after
each change: one run costs a large part of the Claude allowance, and one-run differences of 2-4 bugs are noise.

Evidence comes from the four security-fix runs of 21 Nov 2026: Phase 1, the Phase 2 re-test, and the
[bundled run](../benchmarks/evaluations/security-fixes-bundled-20261121/README.md), with 54 tuning bugs and their
54 fixed versions.

## Where Pull Pilot stands

| What | Result | What limits it |
| --- | --- | --- |
| Finds the bug at the right lines | 52 / 54 | Nearly maxed out |
| Calls it a security issue in a comment on the code | 43-47 / 54 (varies by run) | **Labelling**: found bugs filed as BUG / PERFORMANCE |
| Wrong security warnings on fixed code | 2 / 54, both "Please check" | **Missing code**: the verifier could not see a function |
| Undecided findings | 16-24 per run | 15 of 24 say the needed code was "not supplied" |
| Tokens | 2.45M for 54 bugs (OCR 1.4M) | The verifier request re-sends the prompt without reusing the cache |

## The changes, in order

### 1. Make the SECURITY label reliable (largest gain)

**Problem.** Every bug lost between runs was found and explained correctly, but labelled as a plain bug. All of
them were denial-of-service bugs from outside input: a slow regex (soupsieve), a panic on an empty network packet
(gitoxide), unbounded memory from repeated client messages (russh), and an endless loop through a folder cycle
(Open WebUI). Python and Rust scored only 3 of 6 because of this.

**Change.**
- `apps/backend/src/services/ai/review-reasoning.ts`, `REVIEW_SECURITY_CHECKS`: add one rule. If input from
  outside the program can crash it, exhaust its memory or CPU, or make it loop forever, label the finding SECURITY
  and name the weakness (for example CWE-400 resource exhaustion, CWE-1333 ReDoS, CWE-674 uncontrolled recursion).
- `apps/backend/src/services/ai/finding-verification.ts` and the verifier output schema: add a field to each
  verdict, `security: { impact: boolean, weakness?: string }`. The verifier reads the exact code, so let it
  **upgrade** a confirmed or undecided finding to SECURITY. It must never downgrade one. An upgrade keeps the
  issue text and adds the weakness name.

**Check offline.** Unit tests: an upgrade changes the category, a downgrade is ignored, and a malformed field
fails like any other bad verdict. Replay the saved bundled-run findings through a fake verifier that returns
`impact: true` for the four lost bugs, and check that the scorer counts them.

**Expected.** About +4 bugs, and less difference between runs. Risk: more security labels on fixed code. The final
run measures this.

### 2. When the verifier says code is missing, fetch it and check again

**Problem.** 15 of 24 undecided verdicts say the needed code was not supplied, for example "`Plugin::getAll()` is
not supplied" (AVideo) or "the body class is not supplied" (Fluentd). Both of those turned into wrong
"Please check" comments on fixed code. Each would have been settled by one function definition.

**Change.**
- Verifier schema: an `UNVERIFIABLE` verdict may list up to 3 `missing` symbols (a name and an optional file).
- New `apps/backend/src/services/ai/definition-lookup.ts`: find where a symbol is defined in the repository
  snapshot with simple per-language patterns (`function name`, `def name`, `func name`, `fn name`,
  `class Name`, `Name::name`). Return a bounded excerpt (about 80 lines each, with a total byte cap). Never run
  repository code.
- `apps/backend/src/services/ai/providers/base.provider.ts`: after the verifier, if any candidates are
  `UNVERIFIABLE` and lookups found something, run the verifier **once more** for only those candidates, with the
  excerpts added as context. Never more than one extra round. Record it in coverage and usage like the first
  verify request.

**Check offline.** Unit tests for the lookup in each language (PHP, Ruby, Rust, C#, C++, Python, Go, Java,
JS/TS), the byte cap, the one-round limit, and the usage receipt. Then run the lookup alone over the saved
`verificationDecisions` reasons and count how many missing symbols it can find in the stored snapshots. That
needs no model call.

**Expected.** Fewer "Please check" comments and both clear false alarms gone. One extra request only when
something is undecided (about 1 in 7 requests).

### 3. Give the reviewer related files in languages without import support

**Problem.** Related files are chosen through imports, and only JS/TS, Go, Java/Kotlin and Python are understood
(`apps/backend/src/services/language-imports.ts`). In PHP, Ruby, Rust, C/C++ and C#, the reviewer sees only the
changed files. The one real bug never found (AVideo, PHP) needs `Plugin::getAll()` from another file.

**Change.** In `apps/backend/src/services/context-retrieval.service.ts`, for files in unsupported languages, take
the class and function names called on the changed lines (for example `Plugin::getAll`) and add the file that
defines each one. Reuse the definition lookup from change 2. Rank these after real imports, cap them by bytes,
and give the reason "defines `Plugin::getAll`, called in the change".

**Check offline.** Unit tests with small PHP, Ruby, Rust and C# fixtures. Run context selection alone on the 54
tuning snapshots, check that AVideo now gets `objects/Plugin.php` or the file that defines `getAll`, and note how
much the context grows.

**Expected.** May find AVideo (+1), and should help the verifier in these five languages. Risk: more tokens.

### 4. Let the verifier reuse the cached prompt

**Problem.** In the bundled run the draft request reads about half its input from the cache, but the verifier
request reads only about 2k tokens. It rewrites almost its whole prompt (10-21k tokens each) because its prompt
does not start with the same text as the draft's. Across the run that is roughly 0.8M re-sent tokens.

**Change.** Put the parts both requests share (the review system text, then the diff, then the context) first,
in the same order and bytes, and put the verifier's own instructions and candidates after them. Prompts are
assembled by the providers in `apps/backend/src/services/ai/providers/` and by the benchmark adapter
`benchmarks/aacr/codex.cjs`. If the verifier needs different system text, keep the shared text as an identical
first block.

**Check offline.** A unit test that the draft and verifier requests share an identical prefix of at least the
diff and the context. The real saving shows as `cachedInputTokens` in the final run.

**Expected.** About 15-20% fewer tokens that count against the limit, with no effect on quality.

### 5. Small benchmark fixes (no model calls)

- Exclude Kedro (CVE-2026-35492) from scoring as a set defect, because its change is only a version line. Keep
  the case in the files and list the exclusion in the score.
- In the scorer, count a finding as security from its category when the tool gives one, and use the text test
  only for tools that give no category. Today a BUG finding counts as security because its text contains
  "sanitiz".
- Report "security comment posted on the code" (confirmed findings plus undecided SECURITY ones) as the main
  number, next to the current ones.

## Not worth doing now

- **More "removed guard" prompting.** Bugs are already located 52 of 54 times. This set is reversed fixes, so
  more of it would mostly fit the benchmark, not real pull requests.
- **Tuning how strict the verifier is.** That was tried in change 2 of Phase 2 and reverted. The verifier dropped
  only 2 candidates in the bundled run, so it is not what holds the score down.

## The one final run (after all changes)

Ask before starting it, because it uses the Claude Pro allowance.

1. Commit and push all changes, and run the backend and benchmark tests.
2. In one session, run Pull Pilot on the 54 tuning bugs with their fixed versions, then on the 18 **holdout**
   bugs with their fixed versions (144 cases). Use product context, the missing-code check and **file reading
   (`--investigate true`)**, because reading files is now on by default for every review, so the run measures what
   users get. Use two state folders, because a folder holds one split:
   `node benchmarks/security-fixes/compare.cjs run --eval benchmarks/evaluations/security-fixes-final-tuning-<date> --tools pullpilot --split tuning --controls true --context product --missing-code true --investigate true --stop-at 1.0`,
   then the same with `--split holdout` and a `...-final-holdout-<date>` folder.
   **Cost is an estimate, not measured:** each tool turn is its own Claude Code session (up to 5 turns, then the
   verifier), against 2 sessions per case without tools, so expect about 2-3 times the earlier 12-15% of a week,
   roughly 25-40%, and a longer run. `--stop-at` and the usage check still stop it safely, and a stopped run resumes.
   The bundled run (`security-fixes-bundled-20261121`, no file reading) is the comparison on tuning. For a paired
   comparison on holdout, optionally run the holdout once more without `--investigate` (about 4-5% more). Score with
   `compare.cjs score --eval <folder> --split <split>` (Kedro excluded and label mode `category` by default;
   `--label-mode text` reproduces older scores).
3. Optionally, run OCR on the 18 holdout bugs too, for the final comparison (about 3-4% more).
4. Judge every security warning on fixed code against the source, as in the bundled run.
5. Record the results in the run folder, `docs/benchmark-results.md`, `benchmarks/current-status.json` and the
   handoff, as AGENTS.md requires. The holdout result is the headline, because nothing was tuned on it.

## Checklist

- [x] 1. SECURITY label rule and verifier upgrade (`3a88124`, `ddc49ec`)
- [x] 2. Fetch missing code and verify again (`4f03a23`, `ddc49ec`, `41a337a`)
- [x] 3. Definition-based context for PHP, Ruby, Rust, C/C++ and C# (`ef5c3e7`, merged in `a739876`)
- [x] 4. Prompt caching, the safe version (`2764177`): only the shared instructions are cache-marked for Claude.
  Sharing the diff between draft and verifier was not done: it would change what the reviewer reads, and the
  benchmark sends each prompt to Claude Code as one block, so the saving cannot be measured there.
- [x] 5. Benchmark scorer fixes (`7fbb020`)
- [x] Benchmark adapter: `--context product`, `--missing-code true` (`c1ede03`)
- [x] File reading on by default for hosted and CLI reviews, one-pass fallback, time limit; benchmark
  `--investigate true` (branch `feature/investigation-default`)
- [ ] Final run: tuning with fixed versions, then holdout once
