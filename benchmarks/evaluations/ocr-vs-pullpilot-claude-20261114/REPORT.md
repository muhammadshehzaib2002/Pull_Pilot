# Pull Pilot vs Alibaba Open Code Review: run report

Written 11/16/2026, 1:19:17 AM (2026-11-15T20:19:17.316Z). Why it stopped: **stopped: usage limit reached and the next reset is in the new week (this week only)**.

Model `claude-sonnet-5-5` through Claude Code 2.1.322 on both sides. Scored by location (same file, within 3 lines);
no AI or human judging. See [README.md](README.md) for the setup and limits.

## Progress

| | Pull Pilot | Alibaba OCR |
| --- | --- | --- |
| PRs completed (of 106) | 23 | 28 |
| PRs completed by both | 23 | 23 |
| PRs failed | 1 | 0 |

## Head to head, on the 23 PRs both completed

| | Pull Pilot | Alibaba OCR | Ahead |
| --- | --- | --- | --- |
| Known defects located | 10 of 87 (11%) | 20 of 87 (23%) | Alibaba OCR |
| Security defects located | 0 of 3 | 0 of 3 | tie |
| Human-written defects located | 1 of 12 | 4 of 12 | Alibaba OCR |
| All reference comments located | 15 of 178 | 30 of 178 | Alibaba OCR |
| Findings made | 15 | 43 | |
| Findings on a known issue | 14 | 26 | |
| Silent reviews (no findings) | 12 | 5 | |
| Input / output tokens | 2375k / 45k | 895k / 27k | Alibaba OCR (fewer) |
| Known issues only this tool located | 5 | 20 | |
| Known issues both located | 10 | 10 | |

## Each tool on all PRs it completed

| | Pull Pilot | Alibaba OCR |
| --- | --- | --- |
| PRs | 23 | 28 |
| Known defects located | 10 of 87 (11%) | 40 of 135 (30%) |
| Security defects located | 0 of 3 | 1 of 5 |
| Findings / on a known issue | 15 / 14 | 62 / 41 |

## Failed PRs

| Tool | PR | Reason |
| --- | --- | --- |
| Pull Pilot | infiniflow/ragflow | CLAUDE_CODE_PLAN_LIMIT |

## Claude usage at the end

5-hour window 0%, weekly 58%. Paid extra usage: not used.

## How to read this

- With 23 shared PRs, differences are not reliable yet; treat this as a progress check.
- Location matching is a proxy: a finding on the right lines can describe another problem, and a correct finding a few lines away is missed.
- Alibaba OCR explores the repository with tools; Pull Pilot receives prepared context. Unchanged files over 64 KB are absent from OCR's local workspaces.
- Not comparable with the earlier `gpt-6.1-sol` results (72 of 441); different model.

Continue later: `npm run benchmark:ocr-compare -- run` (see README).
