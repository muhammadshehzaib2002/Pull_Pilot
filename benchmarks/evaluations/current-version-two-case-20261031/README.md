# Current-version check: the two historical security misses

**The current repository version reported both target bugs in this fresh test.**

Tested commit: `c78059fe5c9629e673ba5f1865a855dabb1d5931`. Model: `gpt-6.1-sol`, medium reasoning, existing Codex sign-in.

| Historical case | Current result | Finding location |
| --- | --- | --- |
| [cline/cline](https://github.com/cline/cline/pull/4786): single-use login state is reused across authentication attempts | Reported and confirmed by the product verifier | src/services/auth/AuthService.ts:33 |
| [wavetermdev/waveterm](https://github.com/wavetermdev/waveterm/pull/1793): authentication swap token is written to a connection log | Reported and confirmed by the product verifier | pkg/shellexec/shellexec.go:262 |

All four review groups completed. The saved draft/verifier answers reproduced through the pinned implementation offline with zero new model calls.

The live run used seven confirmed model sessions, with 234,070 reported input tokens and 5,220 output tokens. API dollar cost is unknown; provider API-key fallback was disabled.

Review prompts contained frozen diff/source and existing generic Pull Pilot rules. They did not receive the audit judgments, expected findings, or targeted bug hints. No reviewer source changes were made for this check.

The original [missed-defect audit](../../../docs/missed-defect-audit-20261031.md) describes the historical run, whose results remain intact. [report.json](report.json) records target findings, source-citation hashes, settings and numeric usage. [replay.json](replay.json) binds the four reproduced groups to the frozen run.

## Interpretation

- Two previously inspected development cases, one fresh review per case. No clean-control or full-benchmark accuracy measurement.
- The shared current draft/verification pipeline was exercised via Codex subscription transport, with the same model and pinned public source as the historical test. Native tools and benchmark answer access were disabled.
- Language rules were on to match the historical setup; hosted rollout defaults and other configured providers may differ.
- Hosted source discovery, scanners, queueing, GitHub comment delivery, npm publication and the deployed website were not tested.
- Findings passed the product verifier and were source-inspected for target matching. This is not independent human verification; other returned candidates were not exhaustively adjudicated.
- Historical audit results remain unchanged. The current test does not establish that a particular code change caused the different model outcomes.

Private plan, exact inputs, current compiled backend, raw draft/verifier outputs and subscription receipts are retained under `.benchmark-runs/current-two-case-20261031-v1/`. A fresh clone cannot reproduce the inference from sanitized reports alone; the private source store and runner are required.
