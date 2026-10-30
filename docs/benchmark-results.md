# Benchmark results

One page with every review-quality result Pull Pilot has recorded so far, in plain
numbers. Each row links to the full report, which has the method, the raw
receipts and the limits. Nothing here has been checked by an independent human
reviewer yet; the judging was done by an AI model against the source, so treat
these as honest development numbers, not production accuracy.

The [20-reference source audit](missed-defect-audit-20261031.md) separates raw
unmatched security references from supported distinct defects, duplicates,
non-actionable claims and unverifiable cases. The counts below retain their
original denominators; they are not independently confirmed vulnerability counts.
The audit made no new model calls or accuracy-improvement claim.

## Headline

- **When Pull Pilot reports something, it is usually right.** On Alibaba's public
  benchmark, 56 of 59 judged findings were valid. On eight real open-source pull
  requests, it made 0 incorrect comments.
- **It misses too much.** On the same public benchmark, 41 of 86 reviews reported
  nothing at all, and it found 0 of 26 security references. Recall, not noise,
  is the main thing to improve.
- **On planted bugs it does well.** 49 of 50 planted bugs found across 97 cases,
  and 10 of 10 in two smaller runs, with few or no false warnings.

## All runs

| Run | What was tested | Result | Model | Report |
| --- | --- | --- | --- | --- |
| Alibaba AACR-Bench, 2026-10-28 | 86 real public pull requests, reference comments from Alibaba's dataset | Matched 5.5% of all 1,506 reference comments, most of them style advice Pull Pilot does not give. Found 31 of 360 reference defects (8.6%); 9 of 58 human-written defects (15.5%); 0 of 26 security references. 41 of 86 reviews were silent. Of its own findings, 56 of 59 judged valid, and 28 were real defects the answer key lacked | Codex | [recall analysis](review-quality-recall-20261028.md) |
| Real pull requests, 2026-10-29 | 8 real open-source PRs, before and after the latest fixes | Both versions found 3 of 6 supported defects; 0 incorrect comments; 1 review failed in each | Codex (`gpt-6.1-sol`) | [evaluation](real-pr-recall-evaluation-20261029.md) |
| Planted-bug domains, 2026-10-18 | 97 cases: 50 changes with a planted bug, 47 correct controls | Found 49 of 50 bugs; 7 unsupported warnings, 5 of them on product-domain controls; 2 extra valid defects | Groq `gpt-oss-120b` | [evaluation](review-quality-evaluation-20261018.md) |
| Payments, 2026-10-27 | 20 payment cases: 10 bugs, 10 correct controls | Found 10 of 10 bugs; no comments on the correct controls | Claude Code (`claude-sonnet-5-5`) | [run](../benchmarks/results/claude-code-payments-20261027/README.md) |
| Extra search pass, 2026-10-28 | 10 labelled bugs, 5 correct controls | Found 10 of 10 with and without the extra pass; no false comments on controls | Codex (`gpt-6.1-sol`) | [comparison](../benchmarks/evaluations/additional-review-20261028/README.md) |
| Against Alibaba Open Code Review, 2026-10-22 | Same 6 small paired cases, same model for both tools | Both found all 3 bugs they reached; neither made an unsupported defect claim. Pull Pilot finished 4 of 6, Alibaba's tool 5 of 6, both stopped by Gemini rate limits | Gemini `gemini-2.5-flash` | [pilot](alibaba-comparison-plan.md#results) |

## Not measured yet

- **No comparison with Claude Code or Codex reviewing on their own.** Every run
  above is Pull Pilot; there is no "same model, no Pull Pilot" baseline.
- **No CodeRabbit comparison.** A runner exists, but no account has been used.
- **No false-warning rate on real pull requests.** The public dataset only has
  pull requests with known problems, so there are no clean real-world controls.
- **No independent human check.** All judging so far is AI-assisted.
- **Runs are not comparable to each other.** They use different models, datasets
  and dates, so do not add them up or rank models from this table.

## How to rerun

The commands, datasets and cost notes are in the
[benchmark guide](../benchmarks/README.md) and the
[AACR-Bench guide](../benchmarks/aacr/README.md). Add a row here when a new run
finishes, with a link to its report, and keep failed and partial runs in it.
