# Pull Pilot vs Alibaba Open Code Review: run report

Written 11/16/2026, 12:43:05 AM (2026-11-15T19:43:05.520Z). Why it stopped: **paused: Claude usage limit**.

Model `claude-sonnet-5-5` through Claude Code 2.1.322 on both sides. Scored by location (same file, within 3 lines);
no AI or human judging. See [README.md](README.md) for the setup and limits.

## Progress

| | Pull Pilot | Alibaba OCR |
| --- | --- | --- |
| PRs completed (of 106) | 21 | 26 |
| PRs completed by both | 21 | 21 |
| PRs failed | 1 | 0 |

## Head to head, on the 21 PRs both completed

| | Pull Pilot | Alibaba OCR | Ahead |
| --- | --- | --- | --- |
| Known defects located | 10 of 83 (12%) | 20 of 83 (24%) | Alibaba OCR |
| Security defects located | 0 of 3 | 0 of 3 | tie |
| Human-written defects located | 1 of 12 | 4 of 12 | Alibaba OCR |
| All reference comments located | 15 of 165 | 30 of 165 | Alibaba OCR |
| Findings made | 15 | 43 | |
| Findings on a known issue | 14 | 26 | |
| Silent reviews (no findings) | 10 | 3 | |
| Input / output tokens | 2208k / 43k | 821k / 25k | Alibaba OCR (fewer) |
| Known issues only this tool located | 5 | 20 | |
| Known issues both located | 10 | 10 | |

## Each tool on all PRs it completed

| | Pull Pilot | Alibaba OCR |
| --- | --- | --- |
| PRs | 21 | 26 |
| Known defects located | 10 of 83 (12%) | 33 of 117 (28%) |
| Security defects located | 0 of 3 | 1 of 4 |
| Findings / on a known issue | 15 / 14 | 55 / 36 |

## Failed PRs

| Tool | PR | Reason |
| --- | --- | --- |
| Pull Pilot | infiniflow/ragflow | CLAUDE_CODE_PLAN_LIMIT |

## Claude usage at the end

5-hour window 98%, weekly 58%. Paid extra usage: not used.

## How to read this

- With 21 shared PRs, differences are not reliable yet; treat this as a progress check.
- Location matching is a proxy: a finding on the right lines can describe another problem, and a correct finding a few lines away is missed.
- Alibaba OCR explores the repository with tools; Pull Pilot receives prepared context. Unchanged files over 64 KB are absent from OCR's local workspaces.
- Not comparable with the earlier `gpt-6.1-sol` results (72 of 441); different model.

Continue later: `npm run benchmark:ocr-compare -- run` (see README).
