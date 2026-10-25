# AACR benchmark handoff — 2026-10-26

Read this before continuing the benchmark. No model calls are needed to inspect
the saved state or regenerate its report.

## Current result

Claude Code now has a separate subscription adapter:
`npm.cmd run benchmark:aacr:claude`. Read the Claude section of [README.md](README.md)
for installation, sign-in, a two-PR smoke run, continuation and public reports.
It does not read `.env.benchmark` or use API-key fallback. Disable account-level
extra usage in Claude for a subscription-only spending boundary. No live Claude
reviews were run during implementation: this machine had no saved Claude login.
Mocked tests and a zero-inference plan validate the adapter; live integration
and subscription metadata acceptance still need confirmation with a signed-in CLI.
Claude starts a separate cohort and **must not reuse Codex checkpoints**.
The Codex state below remains its own authoritative result.

- Workflow: **Codex-plan delegated fixed-context baseline**, model `gpt-6.1-sol`.
- Uses existing ChatGPT/Codex CLI sign-in; API-key fallback is disabled.
- Pinned Alibaba evaluation input: **196 PRs**, 50 repositories, 10 languages.
- **106** PRs have prepared source; **90** source preparations are unavailable.
- **86** completed reviews, **20** timed-out reviews, **0** prepared PRs pending.
- **68 candidate findings**, still unadjudicated; these are not 68 confirmed bugs.
- **178** cumulative Codex sessions; **158** metered and **20** unconfirmed.
- Reported usage: **4,411,357 input tokens**, **34,451 output tokens**.
  Whole-run totals are unknown because timed-out sessions lack usage.
- All prepared pending PRs were processed; there is no new stop reason. The run
  remains `PARTIAL` because it retains the original 20 timed-out reviews. Source
  for another 90 PRs is still unavailable. Saved allowance snapshots are historical.
- Published summary: [codex-status.v2.md](codex-status.v2.md).
- Published coverage/findings/provenance: [codex-status.v2.json](codex-status.v2.json).

This baseline does **not** exercise the hosted search/read investigation loop,
deterministic scanners, queues or GitHub delivery. Keep it separate from
Gemini/Groq runs and from future tool-enabled Codex experiments.

## Exact local restart point

Authoritative checkpoint:

```text
.benchmark-runs/aacr-codex-live-v7/codex-run.json
```

Prepared input store:

```text
.benchmark-datasets/aacr/
```

Both directories are Git-ignored. Another assistant in this same workspace can
use them. A fresh clone gets the runner, reports and this note, **not** these
checkpoints or prepared source objects. For another machine, privately preserve
the input store and Codex run directories, or restore a verified equivalent.
Do not substitute newly collected inputs when frozen hashes differ. Do not copy
`.env` files or authentication tokens into the public repository; sign in to
Codex normally on the destination machine.

## Completed continuation; do not repeat it

The user-requested continuation from v6 to v7 completed at
`2026-10-25T21:08:26.048Z`. It reviewed all **29** previously pending PRs in
**62** new sessions, with no new failed reviews and **25** additional candidate
findings. It used **1,759,196** reported input and **12,272** output tokens through
the existing Codex ChatGPT sign-in, with no provider API keys or API fallback.

The model and CLI are unchanged. The 57 previously completed reviews and the
20 failed-review receipts were checked against v6 and are unchanged, apart from
continuation provenance. The new checkpoint already includes inherited receipts;
do not add parent counts again. No inference is needed to inspect this state.

There are **no pending prepared PRs left to resume**. Do not start another run
expecting those 29 PRs to be pending. The 20 timed-out reviews remain failed;
any explicit retest needs a separately recorded decision/cohort. Expanding source
coverage for the 90 unavailable PRs is separate work. Check live allowance before
any subsequently authorized inference; old snapshots do not establish today's limits.

Regenerate the current report with **no model calls**:

```powershell
npm.cmd run benchmark:aacr:codex:report -- --run .benchmark-runs/aacr-codex-live-v7/codex-run.json --out benchmarks/aacr
```

After a future continuation, report its latest checkpoint alone: it already
contains inherited receipts. Do not add parent counts again.

## Matching and scores

Reference matching is **pending**. The evaluation-only references/findings are in:

```text
.benchmark-runs/aacr-codex-live-v7/codex-judge-packet.json
```

The runner produces this packet after review. References must never reach the
review model. The upstream export also contains one recorded invalid reference
anchor; preserve that warning rather than inventing coordinates.

Next work: verify the 68 candidate findings against reference issues; align issue categories, duplicate handling,
additional valid findings, and failed/missing-review denominators. Implement and
validate semantic judging before reporting precision, recall or F1. No completed
integration with Alibaba's semantic judge is claimed. A filename/line/string
match alone is not an accuracy score.

## Code, tests and source control

- Runner: `codex.cjs`; client/auth isolation: `codex-client.cjs`.
- Read-only quota checks: `codex-limits.cjs`; publisher: `codex-report.cjs`.
- Last implementation validation: `npm.cmd run benchmark:aacr:test` — **41 tests passed**.
  This continuation changed reports/docs only; saved receipts and counts were
  checked without further model calls or changes to the runner.
- Recent implementation commits: `212be80`, `2688f16`, `b7de9c3`, `c76fe8d`.
- GitHub pushes last failed with **HTTP 403: account suspended**. Local commits
  are not proof that GitHub received the work. Do not force-push or change login.

Switching the assistant used to maintain this project does not require changing
the benchmark review model. Changing that review model starts a separate cohort.
