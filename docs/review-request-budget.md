# Review request budgeting

`AI_MAX_PROMPT_BYTES` optionally lowers the 96 KiB deployment ceiling.
`OPENAI_MAX_PROMPT_BYTES`, `CLAUDE_MAX_PROMPT_BYTES`, `GEMINI_MAX_PROMPT_BYTES`,
`GROK_MAX_PROMPT_BYTES`, and `GROQ_MAX_PROMPT_BYTES` can lower it further for a provider. Values must be
whole numbers from 1,024 to 98,304; invalid settings fail before dispatch.
Repository rules cannot change these deployment settings.

The full system policy, owner rules, labeled diff and missing-context notice are
mandatory. If they do not fit, the review fails locally rather than reviewing a
silently shortened change. Optional repository context is rendered within the
remaining UTF-8 byte allowance. Whole historical/feedback blocks are included
only if space remains. Source-reference validation uses the exact selected
context budget for that request, including when calls overlap.

The renderer retains its nearest-related-file order, reserves related-file space
and reuses its unused share for changed source. Some blocks may be omitted as a whole. Omitted or
partial source is not evidence of invalid input, and cannot be cited as supplied
evidence. A byte ceiling is not an exact tokenizer or a guarantee of provider
acceptance. Output limits, account quotas and provider serialization still apply.
No paid request is automatically replayed after rejection or invalid output.

For new runs of the constrained Groq benchmark, use `GROQ_MAX_PROMPT_BYTES=16000`
alongside its established model/base URL. This is an empirically tested local
profile, not a universal Groq limit. Groq publishes account-specific token limits
and response headers in its [rate-limit documentation](https://console.groq.com/docs/rate-limits).

The previously rejected ky #880 regression reached HTTP 200 with this profile:
14,775 prompt bytes, 3,406 input tokens and 1,144 output tokens. Its response
failed evidence validation, so this is request-size recovery evidence only,
not a successful review or accuracy claim. The failed original and recovery
attempt remain separate in the ignored run store. Later evaluations retain
numeric byte-budget receipts without recording source or credentials.
