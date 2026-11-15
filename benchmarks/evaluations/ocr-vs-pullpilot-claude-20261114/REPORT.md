# Pull Pilot vs Alibaba Open Code Review: run report

Written 11/16/2026, 2:41:18 AM (2026-11-15T21:41:18.576Z). Why it stopped: **stopped: usage limit reached and the next reset is in the new week (this week only)**.

Model `claude-sonnet-5-5` through Claude Code 2.1.322 on both sides. Scored by location (same file, within 3 lines);
no AI or human judging. See [README.md](README.md) for the setup and limits.

## Progress

| | Pull Pilot | Alibaba OCR |
| --- | --- | --- |
| PRs completed (of 106) | 58 | 64 |
| PRs completed by both | 58 | 58 |
| PRs failed | 2 | 1 |

## Head to head, on the 58 PRs both completed

| | Pull Pilot | Alibaba OCR | Ahead |
| --- | --- | --- | --- |
| Known defects located | 36 of 242 (15%) | 81 of 242 (33%) | Alibaba OCR |
| Security defects located | 2 of 16 | 6 of 16 | Alibaba OCR |
| Human-written defects located | 9 of 43 | 18 of 43 | Alibaba OCR |
| All reference comments located | 47 of 434 | 110 of 434 | Alibaba OCR |
| Findings made | 58 | 132 | |
| Findings on a known issue | 43 | 85 | |
| Silent reviews (no findings) | 27 | 10 | |
| Input / output tokens | 6558k / 142k | 2173k / 66k | Alibaba OCR (fewer) |
| Known issues only this tool located | 15 | 78 | |
| Known issues both located | 32 | 32 | |

## Each tool on all PRs it completed

| | Pull Pilot | Alibaba OCR |
| --- | --- | --- |
| PRs | 58 | 64 |
| Known defects located | 36 of 242 (15%) | 91 of 282 (32%) |
| Security defects located | 2 of 16 | 12 of 28 |
| Findings / on a known issue | 58 / 43 | 145 / 96 |

## Failed PRs

| Tool | PR | Reason |
| --- | --- | --- |
| Pull Pilot | infiniflow/ragflow | CLAUDE_CODE_PLAN_LIMIT |
| Pull Pilot | unionlabs/union | CLAUDE_CODE_PLAN_LIMIT |
| Alibaba OCR | alibaba/spring-ai-alibaba | CLAUDE_CODE_PLAN_LIMIT |

## Claude usage at the end

5-hour window 99%, weekly 66%. Paid extra usage: not used.

## How to read this

- With 58 shared PRs, differences of a few defects can still be noise.
- Location matching is a proxy: a finding on the right lines can describe another problem, and a correct finding a few lines away is missed.
- Alibaba OCR explores the repository with tools; Pull Pilot receives prepared context. Unchanged files over 64 KB are absent from OCR's local workspaces.
- Not comparable with the earlier `gpt-6.1-sol` results (72 of 441); different model.

Continue later: `npm run benchmark:ocr-compare -- run` (see README).
