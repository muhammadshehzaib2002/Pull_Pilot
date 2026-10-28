# Citation and control-path follow-up

**Live adjudication did not run: recall, security detection, correctness and false-warning metrics are unavailable. Counts below are unadjudicated provider-confirmed candidates, not independently confirmed bugs.**

Status: PARTIAL. Paired complete and judged PRs: 0/4.
Baseline: 784c0a6d1c5be678c73ade3f31e73c93d907365c. Candidate: 65e708ef58b19d616235d17067712f611ef38c9b. Model: gpt-6.1-sol; codex-cli 0.164.0-alpha.11.1.

| Metric | Before latest fixes | Latest fixes |
| --- | ---: | ---: |
| Completed reviews | 4 | 4 |
| Failed reviews | 0 | 0 |
| Unattempted reviews | 0 | 0 |
| Silent completed reviews | 2 | 1 |
| Provider-confirmed candidates (unadjudicated) | 3 | 5 |
| Worth-a-look candidates | 0 | 0 |
| Supported confirmed comments | Not adjudicated | Not adjudicated |
| Incorrect confirmed comments | Not adjudicated | Not adjudicated |
| Unverifiable confirmed comments | Not adjudicated | Not adjudicated |
| Incorrect worth-a-look comments | Not adjudicated | Not adjudicated |
| Raw defect references matched | Not adjudicated | Not adjudicated |
| Raw security references matched | Not adjudicated | Not adjudicated |
| Human defect references matched | Not adjudicated | Not adjudicated |
| Audited distinct defects found | Not adjudicated | Not adjudicated |
| Audited distinct security defects found | Not adjudicated | Not adjudicated |
| Audited defects including possible candidates | Not adjudicated | Not adjudicated |
| Median complete review time (seconds) | 35.2 | 76.2 |
| Review sessions | 6 | 7 |
| Reported input tokens | 278664 | 226759 |
| Reported output tokens | 3680 | 5113 |

Total sessions including judging: 13. Unconfirmed usage sessions: 0. API dollar cost: unknown (Codex subscription, no API-key fallback).

## Frozen panel

- [mpv-player/mpv (C)](https://github.com/mpv-player/mpv/pull/16164): SECURITY_REFERENCE; source SHA-256 89bfbc004d8fc9011859c477fbe673fa32e985041e1c0e23af49382ef5a67925.
- [cline/cline (TypeScript)](https://github.com/cline/cline/pull/4786): SECURITY_REFERENCE; source SHA-256 6ee413803100154707d726b9a07010e864a0e5f94c2816a678f0cb4e473848a0.
- [ollama/ollama (Go)](https://github.com/ollama/ollama/pull/9379): SECURITY_REFERENCE; source SHA-256 0d93abb69ed0b5a4392d779e241e09f3b05e54871d247e93866cc97e8e05f743.
- [dotnet/aspnetcore (C#)](https://github.com/dotnet/aspnetcore/pull/59322): SECURITY_REFERENCE; source SHA-256 4e7683b6171f93919f5ff9580d88e7a17b7044230808bcc51649dd3c5b80516b.

## Limits

- Selected four-PR development retest of previously inspected failures/misses; not a holdout. The mpv contrast is not a guaranteed clean-PR control.
- One observation per version/PR; sampling and model variability prevent general accuracy claims.
- Same-model, reference-assisted provisional judging; reference validity and matching may be wrong. No independent human verification.
- Recall metrics use only paired complete and successfully judged PRs; failures and unattempted cases remain explicit.
- Raw reference recall counts duplicate/advisory references; audited counts exclude refuted/unverifiable references and merge judged duplicate root causes.
- Confirmed findings and worth-a-look candidates are separate. Possible findings do not increase confirmed recall.
- Fixed-context shared provider pipeline only; no hosted investigation, deterministic scanners, queues, comment delivery or convention-discovery evaluation.
- No clean controls in this positive-PR dataset: incorrect-comment counts are available, clean-PR false-warning rate is unavailable.
- Subscription token usage is measured; API dollar cost is unknown, and unconfirmed sessions may have unknown usage.

Private source, raw model responses and account allowance snapshots are not published. See report.json for per-case findings, provisional judgments and citation hashes.

See [SUMMARY.md](SUMMARY.md) for the planned-cohort reference audit and [the analysis](../../../docs/review-recall-improvement-20261029.md) for interpretation.
