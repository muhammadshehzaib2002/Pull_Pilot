# PullPilot + Claude on the AACR PRs Codex did not finish

**Reviews by PullPilot running Claude Sonnet 5.5; findings judged by Claude Opus 5.5. Provisional model judgment, not human verification or an official Alibaba score.** Kept separate from the Codex results.

## Coverage

Of 196 benchmark PRs, 86 already had a completed Codex review and were not repeated. PullPilot+Claude reviewed **90** of the rest (2 of them with only binary or no-text files skipped). Not reviewable: 1 LICENSE_UNAVAILABLE, 5 REVIEW_DIFF_LIMIT, 11 PINNED_COMMIT_UNAVAILABLE, 3 REVIEW_FILE_LIMIT.

Review usage: 202 Claude sessions, 7695335 input tokens (mostly cache reads), 172849 output tokens, on the Claude subscription.

## The 88 candidate findings

| Outcome | Count |
| --- | ---: |
| Matches a known benchmark issue | 41 |
| Valid, not in the benchmark | 29 |
| Duplicate of another valid finding | 3 |
| False positive | 8 |
| Cannot verify from the supplied code | 7 |
| Not evaluated | 0 |

## Provisional scores

- **Precision:** 89.7% (70 of 78 decided findings). Range 82.3%–90.6% depending on the unverifiable ones.
- **Recall:** 6.2% (48 of 776 reference comments in the reviewed PRs). Understates true recall: reference comments include duplicates and style notes.
- **F1:** 11.6%.

## Limitations

- Model judgment by Claude Opus 5.5 of reviews by Claude Sonnet 5.5 (same model family), reference-assisted; not human verification or an official Alibaba score.
- These PRs are the ones Codex did not complete, so this score is not directly comparable with the Codex score on other PRs.
- Recall counts raw reference comments, which can be duplicated, stylistic or AI-generated; it understates true recall.
- Judge saw bounded frozen source (files over 64 KiB excluded), so some claims stay unverifiable.
- Source for ClickHouse PRs needed a 15-minute Git fetch limit instead of 2 minutes; the prepared content and recipe are otherwise unchanged.
- One trial attempt failed before reaching Claude because of a relative CLI path; it is kept in .benchmark-runs/aacr-claude-live-v1 and the run restarted as a fresh cohort.

Per-finding verdicts and rationales: claude-review-status.v1.json. Prompts, reference answers, source and receipts stay private under .benchmark-runs/.
