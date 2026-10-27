# Claude Code payments run after evidence IDs — 2026-10-27

All **20 payment cases** completed. Delivered reviews detected **10 of 10 known
bugs** and returned **no comments on the 10 correct controls**. This is a
single development-set pass, not a production accuracy claim.

The four payment bugs rejected on 2026-10-22 with `reference-not-changed`
(signature bypass, declined-as-paid, out-of-order webhook, webhook replay) each
completed with one finding. All four remove a guard; evidence IDs on removed
lines (`ed970ee`) give the reviewer a legal citation for that cause.

| | 2026-10-22 Groq domain run | This run |
| --- | ---: | ---: |
| Payment cases attempted | 17 | 20 |
| Successful / failed | 11 / 6 | 20 / 0 |
| Known bugs detected | 5 / 10 | 10 / 10 |
| Incorrect comments | 2 | 0 |

## Not a controlled comparison

- The model differs: Claude Code `claude-sonnet-5-5` here, Groq
  `openai/gpt-oss-120b` before. Model capacity, not the evidence change alone,
  may explain part of the difference.
- The earlier HTTP 413 (`seed-payments-retry-idempotency-bug`, 8,017 tokens
  against an 8,000 limit) is a Groq request-size limit. Claude's larger limit
  avoids it; this run says nothing about Groq prompt budgets.
- The earlier run omitted three payment controls; this run includes all 20.
- Adjudication is a Claude-assisted source/contract audit (`claude-opus-5-5`),
  not independent human validation. Each finding names the frozen trigger and
  consequence; rationales are in [labels.json](labels.json).

## Setup

- Implementation: `075ce8c` plus the `--provider CLAUDE_CODE` runner option.
  Corpus SHA-256 `857fc055…0348`; one repetition; default single-call strategy.
- Claude Code 2.1.207 with claude.ai subscription sign-in. The child process
  receives an OS-only environment, no provider API keys, no tools, hooks or MCP
  servers. Answers pass the production `reviewResponse` evidence validation.
- 131,542 reported input and 8,770 output tokens. Subscription token counts are
  not an invoice; currency cost is unknown, not zero.
- Median / p95 successful case duration 7.5 / 13.9 seconds, including CLI start.

```sh
npm run build --workspace=apps/backend
node benchmarks/run.cjs --mode live --provider CLAUDE_CODE --domain payments --timeout-ms 300000 --out .benchmark-runs/claude-code-payments
```

Set `CLAUDE_CODE_MODEL` to choose another model. See [report.md](report.md) for
per-category metrics and [run.json](run.json) for every attempt.
