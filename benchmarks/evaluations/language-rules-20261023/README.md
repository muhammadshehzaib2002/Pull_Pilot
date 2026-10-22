# Language-rule confirmation pilot

The pilot stopped after **two baseline attempts**: one completed review and one
`ai-rate-limited` failure. Four baseline cases and all six candidate cases remain
unattempted. No comparison of pack effectiveness is possible. No failed request
was replayed and no provider was switched after failure.

The [pre-dispatch plan](../language-rules-20261023-plan.json) capped the run at
12 reviews, one call per review, zero automatic retries and a 90-second request
deadline. Both cohorts were to use Gemini `gemini-2.5-flash`, identical authored
source/contract inputs and production grouping. Group counts and hashes were
[frozen](../language-rules-20261023-freeze.json) before dispatch. These six
authored cases are not a representative production sample or an independent
human holdout.

| Baseline case | Status |
| --- | --- |
| Go missing-file error regression | Completed; one unsupported panic claim |
| Correct workflow title handling | Provider rate-limit failure |
| Other four cases | Unattempted |
| Candidate with packs enabled | Entirely unattempted |

## Source and runtime audit

The Go comment correctly noticed the removed `os.Open` error check and suggested
restoring it. Its central consequence, a panic from `Close` on a nil `*os.File`,
is false. The actual regression replaces the original missing-file error with
`os.ErrInvalid`. CRITICAL severity is unsupported by this fixture's contract.

The [authored proof](../../language-rules-go-proof_test.go) passed on **Go 1.26.2,
Windows/AMD64**. It checks actual error values, confirms no panic and verifies
both readers preserve valid temporary-file contents. Go's source returns
`ErrInvalid` from [nil-file validity checks](https://go.dev/src/os/file_posix.go)
used by [File.Read](https://go.dev/src/os/file.go). No customer or downloaded
fixture code was executed.

The [audit labels](baseline-labels.json) conservatively classify the comment as
unsupported as written rather than awarding a fully correct target detection.
The real ignored-error regression remains in the corpus. The original prediction,
severity, failure and usage remain unchanged in [baseline-run.json](baseline-run.json).
This audit is Codex-assisted; independent human validation is pending. The
generated [report](baseline-report.md) covers only the two attempted cases and
does not estimate product-wide accuracy. The failed clean control receives no
false-positive-reduction credit.

## Follow-up and limits

After stopping, the Go pack was revised to **1.0.1** to distinguish nil-safe
standard-library methods from panics and preserve original-error contracts.
Strict configuration parsing also rejects an explicit null scoped-rule list.
These final changes were verified offline, without a live candidate run. The
frozen baseline hash describes the earlier source, not a prediction from the
revised pack. Frozen predictions and inputs were not changed.

Only the completed review has usage: 3,127 input and 2,045 reported output tokens.
Failed-request usage and verified prices are unavailable; currency cost remains
unknown. Broad rollout gates are unmet. Packs stay off by default. A fresh
recorded evaluation and larger unused holdout are required before accuracy
improvement claims or broad production enablement.
