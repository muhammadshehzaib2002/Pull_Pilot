# Claude check of Codex's AACR findings

**Provisional, model-assisted judgment by Claude (claude-opus-5-5) of the findings Codex (gpt-6.1-sol) reported. It is not human verification or an official Alibaba score.** Status: **FINISHED** (49 of 49 PRs judged).

## The 68 candidate findings

| Outcome | Completed reviews | Failed reviews | Total |
| --- | ---: | ---: | ---: |
| Matches a known benchmark issue | 28 | 1 | 29 |
| Valid, not in the benchmark | 28 | 3 | 31 |
| Duplicate of another valid finding | 1 | 0 | 1 |
| False positive | 3 | 2 | 5 |
| Cannot verify from the supplied code | 2 | 0 | 2 |
| Not evaluated | 0 | 0 | 0 |

## Provisional scores (completed reviews only)

Scope: 86 PRs with a completed review. The 20 failed reviews and 90 PRs without source are excluded. Duplicates are not counted as extra true positives.

- **Precision:** 94.9% of the findings the judge could decide (56 of 59). If every unverifiable finding is wrong: 91.8%. If every one is right: 95.1%.
- **Recall:** 5.5% (32 of 587 benchmark reference comments in those PRs). Reference comments include duplicates and style notes, so this understates true recall.
- **F1:** 10.3% (range 10.3%–10.3%).

## Second opinion

A separate Claude judge re-checked 8 randomly chosen PRs (9 findings) without seeing the first verdicts. It gave the same verdict on 8 of 9, and the same verdict and reference match on 7. Both judges are the same model, so agreement shows consistency, not independent truth.

## How the inputs were checked

The private Codex checkpoints were not available, so the inputs were rebuilt from public sources. The AACR answer key matched its pinned SHA-256. For all 49 of 49 PRs with findings, the rebuilt diff reproduces Codex's published file-group IDs exactly, so the judge saw the same changes Codex reviewed. Short Git object IDs in diff headers differ by cache size; the exact length Codex used was recovered per PR.

## Limitations

- Model judgment by Claude (claude-opus-5-5), reference-assisted; not independent human verification or an official Alibaba score.
- Judge saw bounded frozen source (files over 64 KiB were never included), so some claims stay unverifiable.
- Recall counts raw reference comments, which can be duplicated, stylistic or AI-generated; it understates true recall and is not deduplicated.
- Only 86 of 196 PRs have a completed review; results do not describe the full dataset.
- Judge isolation was by instruction to subagents with tool access, not by the sandboxed CLI adapter; the Claude CLI here (2.1.207) is older than the adapter requires (2.1.248).
- Judges could re-run a citation checker and fix citations before submitting; Codex judging has no such step.

Per-finding verdicts, rationales and citation hashes are in claude-adjudication-status.v1.json. Prompts, reference answers and source stay private in .benchmark-runs/aacr-claude-adjudication-v1/.
