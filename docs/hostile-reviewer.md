# Hostile second reviewer (skeptic pass) and confidence scores

The [source-backed second pass](finding-verification.md) asks the same model to confirm each
candidate. The skeptic is a different job: a separate prompt that tries to **disprove** each
finding from cited source, then a score that decides what is shown. It is a model cross-check,
not proof. Implementation: `packages/cli/lib/skeptic.cjs`.

## Using it

    pullpilot review --skeptic                       # score findings; those under 0.35 go in "Worth a second look"
    pullpilot review --skeptic --min-confidence 0.6  # stricter floor (0-1)
    pullpilot review --skeptic --hide-second-look    # old quiet output: only a count of the doubtful ones
    pullpilot review --skeptic --fail-on high --fail-on-second-look   # let doubtful findings count for the exit code
    pullpilot review --skeptic --max-skeptic-calls 5 # cost ceiling (default 10, max 100)
    pullpilot delegate review --group <id> --json    # keyless: ends with the skeptic checklist

Off by default: without `--skeptic` nothing changes and no extra model call is made.
`--min-confidence`, `--hide-second-look`, `--fail-on-second-look`, `--show-hidden` (a no-op kept for old scripts) and `--max-skeptic-calls` need `--skeptic`; on
`delegate review` only `--min-confidence` is accepted (it sets the floor named in the checklist).

## How a finding is scored

1. **Evidence check (no model).** The cited line must exist in the reviewed revision, every
   head/context reference must exist, and code quoted in backticks in the issue must appear in
   the file (text that is also in the suggestion is treated as proposed code and ignored).
   A failure scores 0 and the finding never reaches the skeptic.
2. **Skip proven findings.** Findings from SAST, secrets, dependency, rule or linter checks (no
   `LLM` source) score 1 and are not sent to the skeptic.
3. **Skeptic.** Findings go in batches of 4, most severe first, at most `--max-skeptic-calls`
   calls. The skeptic sees the claim plus numbered source around the line and returns
   `upheld | weakened | refuted`, counter-evidence (path, line range, exact quote) and reasoning.
   Quotes are checked against the file. A `refuted` verdict without a valid citation becomes `weakened`.
4. **Score.** `claim x verdict`, plus 0.1 if two passes found it, plus 0.1 if it was upheld with
   checked source. Claim: CRITICAL 0.85, HIGH 0.75, MEDIUM 0.65, LOW 0.55. Verdict: upheld 1,
   weakened 0.5, refuted 0.15, unchecked 0.9. Weights are a heuristic, not a measured rate.
5. **Floor.** Under `--min-confidence` (default 0.35) a finding is demoted, not hidden: it goes
   under "Worth a second look (N)" with its confidence, verdict and counter-evidence, sorted by
   score then severity. A benchmark showed hiding lost real bugs, so nothing is hidden by default.
   Findings that fail the hard evidence check in step 1 are in neither list; they are counted as
   "N dropped as unsupported" with the reason.
6. **Exit codes.** `--fail-on` and `--fail-open` look at the main list only, so a commit hook is not
   blocked by doubtful findings. `--fail-on-second-look` includes the second-look list.

A failed or over-budget call leaves findings visible with verdict `unchecked`; a provider that
cannot run the pass reports "Skeptic: not run" and hides nothing.

## Output

Text and Markdown add `confidence 0.75 (skeptic upheld)` to each finding and a `Skeptic:` summary.
JSON adds per finding `confidenceScore` and `skeptic { verdict, counterEvidence[], reasoning, basis[] }`,
plus top-level `skeptic { status, calls, maxCalls, checked, upheld, weakened, refuted,
provenSkipped, invalidEvidence, unchecked, secondLook, dropped, hidden, hideSecondLook, minConfidence, errors }`
and the arrays `findings` (main list), `secondLook` and `droppedUnsupported` (`[{ filePath, lineNumber, reason, ... }]`).
`hidden` is now 0 unless `--hide-second-look` was used. `hiddenFindings` is a deprecated alias of
`secondLook`, present only with `--show-hidden`.

## Delegated (keyless) mode

`delegate review --group <id>` appends a **SECOND PASS - SKEPTIC CHECKLIST** to the group's
`rules`, and adds `secondPass { required, minConfidence, instructions }`. The coding agent tries
to disprove each drafted finding (guards, callers, tests, config, fix check), attaches verdict,
quoted counter-evidence and a confidence from the same rubric, and lists findings under the floor
under "Worth a second look (N)" (never dropped; only findings whose cited line or quote does not exist are dropped, with a count). The CLI cannot enforce this; it is an instruction.

## Limits

Risk score and `possible` (worth-a-look) findings are computed before the skeptic and are not
rescored. The skeptic uses the review provider's own model, so errors can correlate, and it
gets source excerpts, not the investigation tools.
