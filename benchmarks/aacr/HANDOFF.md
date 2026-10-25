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
Claude starts a separate cohort and **must not reuse the Codex v6 checkpoint**.
The Codex state below remains its own authoritative result.

- Workflow: **Codex-plan delegated fixed-context baseline**, model `gpt-6.1-sol`.
- Uses existing ChatGPT/Codex CLI sign-in; API-key fallback is disabled.
- Pinned Alibaba evaluation input: **196 PRs**, 50 repositories, 10 languages.
- **106** PRs have prepared source; **90** source preparations are unavailable.
- **57** completed reviews, **20** timed-out reviews, **29** prepared PRs pending.
- **43 candidate findings**, still unadjudicated; these are not 43 confirmed bugs.
- **116** cumulative Codex sessions; **96** metered and **20** unconfirmed.
- Reported usage: **2,652,161 input tokens**, **22,179 output tokens**.
  Whole-run totals are unknown because timed-out sessions lack usage.
- The run stopped with `CODEX_PLAN_LIMIT`. The recorded quota snapshot describes
  the stop, not today's live allowance. Check live allowance before new inference.
- Published summary: [codex-status.v2.md](codex-status.v2.md).
- Published coverage/findings/provenance: [codex-status.v2.json](codex-status.v2.json).

This baseline does **not** exercise the hosted search/read investigation loop,
deterministic scanners, queues or GitHub delivery. Keep it separate from
Gemini/Groq runs and from future tool-enabled Codex experiments.

## Exact local restart point

Authoritative checkpoint:

```text
.benchmark-runs/aacr-codex-live-v6/codex-run.json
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

## Continue without repeating reviews

Only start live inference when the user requests continuation. The following
command uses a **new** output directory and keeps the previous 116 sessions in
the cumulative 198-session cap:

```powershell
npm.cmd run benchmark:aacr:codex -- --mode live --model gpt-6.1-sol --max-cases 106 --max-sessions 198 --continue-from .benchmark-runs/aacr-codex-live-v6/codex-run.json --out .benchmark-runs/aacr-codex-live-v7
```

Ensure `v7` does not already hold another cohort. Keep the model, frozen inputs,
production implementation and prompt/client contract unchanged. The runner
checks sign-in and live plan windows, reuses completed receipts, and stops before
new inference when quota is exhausted or cannot be verified. A quota lookup can
retry; an uncertain model review is **not** replayed. The 20 timed-out reviews
remain failed; any explicit retest needs a separately recorded decision/cohort.
If compatibility checks fail, inspect the mismatch instead of resetting history.

Regenerate the current report with **no model calls**:

```powershell
npm.cmd run benchmark:aacr:codex:report -- --run .benchmark-runs/aacr-codex-live-v6/codex-run.json --out benchmarks/aacr
```

After a future continuation, report its latest checkpoint alone: it already
contains inherited receipts. Do not add parent counts again.

## Matching and scores

Reference matching is **pending**. The evaluation-only references/findings are in:

```text
.benchmark-runs/aacr-codex-live-v6/codex-judge-packet.json
```

The runner produces this packet after review. References must never reach the
review model. The upstream export also contains one recorded invalid reference
anchor; preserve that warning rather than inventing coordinates.

Next work: continue the 29 pending prepared PRs when requested; verify candidate
findings against reference issues; align issue categories, duplicate handling,
additional valid findings, and failed/missing-review denominators. Implement and
validate semantic judging before reporting precision, recall or F1. No completed
integration with Alibaba's semantic judge is claimed. A filename/line/string
match alone is not an accuracy score.

## Code, tests and source control

- Runner: `codex.cjs`; client/auth isolation: `codex-client.cjs`.
- Read-only quota checks: `codex-limits.cjs`; publisher: `codex-report.cjs`.
- Validation: `npm.cmd run benchmark:aacr:test` — **34 tests passed**.
- Recent implementation commits: `212be80`, `2688f16`, `b7de9c3`.
- GitHub pushes last failed with **HTTP 403: account suspended**. Local commits
  are not proof that GitHub received the work. Do not force-push or change login.

Switching the assistant used to maintain this project does not require changing
the benchmark review model. Changing that review model starts a separate cohort.
