# Frozen real-PR latest-fixes comparison

**Provisional development results; no independent human verification or general accuracy claim.**

Status: PARTIAL. Paired complete and judged PRs: 7/8.
Baseline: 3585739340cd02f23bcecdc194fdaf37f4fbf245. Candidate: 1eaaac5d8eea24c9b9a3a8299b975322c61d5ba8. Model: gpt-6.1-sol; codex-cli 0.164.0-alpha.11.1.

| Metric | Before latest fixes | Latest fixes |
| --- | ---: | ---: |
| Completed reviews | 7 | 7 |
| Failed reviews | 1 | 1 |
| Unattempted reviews | 0 | 0 |
| Silent completed reviews | 3 | 4 |
| Confirmed findings | 4 | 3 |
| Worth-a-look candidates | 0 | 0 |
| Supported confirmed comments | 4 | 3 |
| Incorrect confirmed comments | 0 | 0 |
| Unverifiable confirmed comments | 0 | 0 |
| Incorrect worth-a-look comments | 0 | 0 |
| Raw defect references matched | 3/25 | 3/25 |
| Raw security references matched | 0/7 | 0/7 |
| Human defect references matched | 1/6 | 1/6 |
| Audited distinct defects found | 3/5 | 3/5 |
| Audited distinct security defects found | 0/0 | 0/0 |
| Audited defects including possible candidates | 3/5 | 3/5 |
| Median complete review time (seconds) | 35.5 | 40.2 |
| Review sessions | 13 | 12 |
| Reported input tokens | 421357 | 383952 |
| Reported output tokens | 6321 | 5784 |

Total sessions including judging: 33. Unconfirmed usage sessions: 0. API dollar cost: unknown (Codex subscription, no API-key fallback).

## Frozen panel

- [mpv-player/mpv (C)](https://github.com/mpv-player/mpv/pull/16164): SECURITY_REFERENCE; source SHA-256 89bfbc004d8fc9011859c477fbe673fa32e985041e1c0e23af49382ef5a67925.
- [cline/cline (TypeScript)](https://github.com/cline/cline/pull/4786): SECURITY_REFERENCE; source SHA-256 6ee413803100154707d726b9a07010e864a0e5f94c2816a678f0cb4e473848a0.
- [ollama/ollama (Go)](https://github.com/ollama/ollama/pull/9379): SECURITY_REFERENCE; source SHA-256 0d93abb69ed0b5a4392d779e241e09f3b05e54871d247e93866cc97e8e05f743.
- [dotnet/aspnetcore (C#)](https://github.com/dotnet/aspnetcore/pull/59322): SECURITY_REFERENCE; source SHA-256 4e7683b6171f93919f5ff9580d88e7a17b7044230808bcc51649dd3c5b80516b.
- [alibaba/spring-ai-alibaba (Java)](https://github.com/alibaba/spring-ai-alibaba/pull/869): SECURITY_REFERENCE; source SHA-256 af8cb3cd893547c31d42d54aa18267bb9b45c53f460a9fd2a62d4c0e552d1cdc.
- [infiniflow/ragflow (Python)](https://github.com/infiniflow/ragflow/pull/7151): SECURITY_REFERENCE; source SHA-256 b69578d0361fd843d9271d188a6533c964a9e225ff9ee2b9330b9658f16e9592.
- [vllm-project/vllm (Python)](https://github.com/vllm-project/vllm/pull/15998): PREVIOUSLY_SILENT; source SHA-256 b7efc809e481cc01ea3de256e191a6077a696b70360fd332950e5fbfce392be5.
- [browser-use/browser-use (Python)](https://github.com/browser-use/browser-use/pull/3172): HUMAN_DEFECT_REFERENCE; source SHA-256 571621447261e53bfda971b3c4825171eee1581262452cbb7acda6a6e262ce82.

## Limits

- Selected, previously inspected eight-PR development panel with security enrichment and bounded frozen context; not a holdout.
- One observation per version/PR; sampling and model variability prevent general accuracy claims.
- Same-model, reference-assisted provisional judging; reference validity and matching may be wrong. No independent human verification.
- Recall metrics use only paired complete and successfully judged PRs; failures and unattempted cases remain explicit.
- Raw reference recall counts duplicate/advisory references; audited counts exclude refuted/unverifiable references and merge judged duplicate root causes.
- Confirmed findings and worth-a-look candidates are separate. Possible findings do not increase confirmed recall.
- Fixed-context shared provider pipeline only; no hosted investigation, deterministic scanners, queues, comment delivery or convention-discovery evaluation.
- No clean controls in this positive-PR dataset: incorrect-comment counts are available, clean-PR false-warning rate is unavailable.
- Subscription token usage is measured; API dollar cost is unknown, and unconfirmed sessions may have unknown usage.

Private source, raw model responses and account allowance snapshots are not published. See report.json for per-case findings, provisional judgments and citation hashes.

See [SUMMARY.md](SUMMARY.md) for all planned PRs, including failed reviews, and [the interpretation](../../../docs/real-pr-recall-evaluation-20261029.md#results) for the conclusion.
