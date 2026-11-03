# Codex plan benchmark: delegated fixed-context review

Authentication: **Codex plan / ChatGPT sign-in**. API-key fallback is disabled. Model: **gpt-6.1-sol**.

The pinned AACR evaluation input contains **196 PRs**; source was prepared for **35**. This cohort planned **35**.

| Coverage | PRs |
| --- | ---: |
| Completed reviews | 32 |
| Failed reviews | 1 |
| Skipped reviews | 0 |
| Prepared PRs still pending | 0 |
| Source unavailable | 161 |

Stop reason: **all planned inputs processed**. Execution status: PARTIAL; review status: PARTIAL.

Sessions started: **100**, including inherited sessions. Metered: **100**. Unconfirmed: **0**. Reported usage: **3127887 input tokens** and **43798 output tokens**. Unconfirmed sessions are not assigned zero usage. Token counts are not a dollar invoice or a measure of remaining plan allowance. Personal quota snapshots remain private.

**48 candidate findings** were recorded; they remain unadjudicated and are not a verified bug count. Precision, recall and F1 remain unavailable.

This tests bounded prepared context and PullPilot's review rules, grouping and evidence validation. It does not exercise the hosted search/read investigation loop, deterministic scanners, queue or delivery. Results stay separate from hosted API-model cohorts. Continued orchestration cohorts are not a controlled comparison. Completed groups are reused; failed or uncertain model sessions are not automatically replayed.

See codex-status.v2.json for every PR, file coverage, candidate findings and run/input hashes. Raw prompts, benchmark reference answers, model reasoning, credentials and personal account/quota details are not published.
