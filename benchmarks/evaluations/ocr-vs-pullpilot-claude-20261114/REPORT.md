# Pull Pilot vs Alibaba Open Code Review: run report

Written 11/16/2026, 12:09:09 AM (2026-11-15T19:09:09.809Z). Why it stopped: **manual score**.

Model `claude-sonnet-5-5` through Claude Code 2.1.322 on both sides. Scored by location (same file, within 3 lines);
no AI or human judging. See [README.md](README.md) for the setup and limits.

## Progress

| | Pull Pilot | Alibaba OCR |
| --- | --- | --- |
| PRs completed (of 106) | 2 | 2 |
| PRs completed by both | 1 | 1 |
| PRs failed | 0 | 4 |

## Head to head, on the 1 PRs both completed

| | Pull Pilot | Alibaba OCR | Ahead |
| --- | --- | --- | --- |
| Known defects located | 1 of 3 (33%) | 1 of 3 (33%) | tie |
| Security defects located | 0 of 0 | 0 of 0 | tie |
| Human-written defects located | 0 of 0 | 0 of 0 | tie |
| All reference comments located | 1 of 5 | 1 of 5 | tie |
| Findings made | 1 | 2 | |
| Findings on a known issue | 1 | 1 | |
| Silent reviews (no findings) | 0 | 0 | |
| Input / output tokens | 78k / 2k | 41k / 1k | Alibaba OCR (fewer) |
| Known issues only this tool located | 0 | 0 | |
| Known issues both located | 1 | 1 | |

## Each tool on all PRs it completed

| | Pull Pilot | Alibaba OCR |
| --- | --- | --- |
| PRs | 2 | 2 |
| Known defects located | 1 of 4 (25%) | 3 of 18 (17%) |
| Security defects located | 0 of 0 | 0 of 1 |
| Findings / on a known issue | 1 / 1 | 5 / 4 |

## Failed PRs

| Tool | PR | Reason |
| --- | --- | --- |
| Alibaba OCR | ppy/osu | WORKSPACE_FAILED |
| Alibaba OCR | ClickHouse/ClickHouse | WORKSPACE_FAILED |
| Alibaba OCR | alibaba/spring-ai-alibaba | GIT_FETCH_FAILED |
| Alibaba OCR | mrdoob/three.js | GIT_FETCH_TIMEOUT |

## Claude usage at the end

Not available.

## How to read this

- With 1 shared PRs, differences are not reliable yet; treat this as a progress check.
- Location matching is a proxy: a finding on the right lines can describe another problem, and a correct finding a few lines away is missed.
- Alibaba OCR explores the repository with tools; Pull Pilot receives prepared context. Unchanged files over 64 KB are absent from OCR's local workspaces.
- Not comparable with the earlier `gpt-6.1-sol` results (72 of 441); different model.

Continue later: `npm run benchmark:ocr-compare -- run` (see README).
