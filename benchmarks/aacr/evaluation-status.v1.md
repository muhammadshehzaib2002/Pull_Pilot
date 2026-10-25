# PullPilot on AACR-Bench: partial live run

The pinned evaluation file contains **196 PRs**, 50 repositories, 10 languages and 1506 reference comments. Upstream advertises 200 PRs.

Prepared source: **106/196**. Unavailable: 90; pending: 0.

| Model | PRs attempted | Trials | Metered responses | Candidate reports | Recorded failures |
| --- | --- | --- | --- | --- | --- |
| GEMINI:gemini-2.5-flash | 7 | 12 | 26 | 9 | ai-response-truncated (2), ai-rate-limited (1), ai-invalid-request (1) |
| GROQ:openai/gpt-oss-120b | 1 | 1 | 0 | 0 | ai-invalid-request (1) |
| GEMINI:gemini-3.8-flash | 2 | 3 | 1 | 0 | ai-provider-unavailable (2) |

**No final accuracy score is available.** Recorded failures were preserved and not automatically repeated. Candidate reports require adjudication; they are not a count of confirmed unique bugs. Inspect the failure reasons in the table and JSON before interpreting coverage.

GEMINI:gemini-2.5-flash: 385343 reported input tokens, 61914 reported output tokens; reported-token price bound $0.2704. Whole-run billing remains unconfirmed.

GROQ:openai/gpt-oss-120b: unknown reported input tokens, unknown reported output tokens; reported-token price bound unavailable. Whole-run billing remains unconfirmed.

GEMINI:gemini-3.8-flash: 8821 reported input tokens, 18 reported output tokens; reported-token price bound $0.0067. Whole-run billing remains unconfirmed.

The user-approved dollar amounts are stopping thresholds/reservations, not amounts charged. No bank details, billing balances or provider invoices were accessed. API usage is associated with the accounts behind the existing benchmark credentials. Free-tier versus paid billing was not verified.

See evaluation-status.v1.json for every PR's source/review coverage and candidate findings. See README.md for pinned import, preparation, model and resume commands.

- Provider runs are separate; no combined accuracy score.
- Candidate reports are not confirmed defects and can overlap across review modes.
- Output limits, failed requests, unavailable source and pending trials remain visible.
- Reported token-price bounds are not invoices; unknown charges remain unknown.
- Original two-PR smoke and accounting continuations span different orchestration cohorts.
- Precision/recall/F1 require verified reference matching and category/denominator alignment.
