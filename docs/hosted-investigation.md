# Code investigation across providers and local workflows

Every configured provider can request additional repository information while
reviewing a group, rather than relying only on preselected JS/TS import context.
Provider adapters share one bounded loop. The existing diff,
rules, related context and final changed-line evidence checks remain in force.

| Provider | Tool protocol |
| --- | --- |
| OpenAI, including configured Codex API models | Responses function calls; reasoning items retained |
| Claude | Native tool-use/tool-result blocks |
| Gemini | Native function calls/responses; thought signatures retained |
| Grok, Groq, DeepSeek | OpenAI-compatible Chat Completions tools |
| Ollama / compatible local server | OpenAI-compatible Chat Completions tools |

Support depends on the chosen model and endpoint supporting tools. An explicit
unsupported-tools rejection fails clearly; there is no silent single-pass retry
or claim that investigation ran. Existing provider credentials and endpoint
validation remain in force. Tests use mocked SDK responses only.

## Enable

Investigation is **on by default** (since 22 November 2026; before that it was off unless set to
`true`). Set `REVIEW_INVESTIGATION_ENABLED=false` in the worker deployment environment to turn it off;
any value other than `true` or `false` fails the review before dispatch. The production Compose file
passes it to both API and worker containers. The saved review plan freezes this choice for that job;
jobs planned before the change keep their saved single-pass choice. The repository
must also have `context.enabled: true` in its effective `.aipr.yml` configuration (the default), so
`context.enabled: false` is a per-repository opt-out.
Use the user's existing provider vault settings. Ollama uses its configured
server/model without a cloud API key. Set `OPENAI_MODEL` to an available
Responses-compatible model ID to select a Codex API model; blank retains gpt-4o.
This uses OpenAI API access, never Codex subscription tokens.

Deploy backend, worker and web together; there is no database migration. Cancel
in-flight investigations if an immediate stop is needed. Disabling the flag
affects newly planned jobs, not the frozen choices of jobs already in progress.

## Flow

1. Existing grouping and owner-rule resolution freeze the input.
2. The selected model receives the diff, context and three tools: `find_files`, `search_code`
   and `read_file`.
3. The worker executes read-only requests against the exact frozen HEAD SHA.
4. Each tool result is sent back as an untrusted native tool-result message.
5. The model returns the usual schemaVersion 2 findings. Only assigned changed
   lines may be cited as finding references. Additional code is background.
6. Existing finding normalization, evidence validation and comment delivery run.

New prompts label added and removed changed lines with server evidence IDs.
The model selects one ID; PullPilot resolves its path, side, line and source hash.
Tool reads supply background and cannot create evidence IDs. Existing saved v2
coordinate citations remain strictly validated. See the
[implementation plan and verification](review-evidence-reference-plan.md).

There is no shell execution, file editing, arbitrary URL fetching, test execution
or model-selected repository/ref. Reads recheck job status and active ownership.
Files must be regular source/contract/documentation blobs from the same commit's
tree. Sensitive and hidden paths, repository ignores, symlinks, submodules and
generated directories are excluded. Source extension eligibility is broader than
the JS/TS import graph (including Python, Java, Go, Prisma and schema files).

## Budgets and incomplete results

- At most four investigation model requests and one final request per group.
- At most 12 tool calls; oversized tool batches fail without execution.
- A 120-second per-group investigation deadline, bounded by the job deadline. When less than 30% of it
  (at least 30 seconds) is left, the next turn must give the final answer from what was read, recorded as
  `TIME_LIMIT` (partial), so a slow conversation still produces a review instead of failing the group.
  Benchmark adapters with slower transports may set a longer deadline (at most 30 minutes); the hosted
  worker never does.
- A 10-second timeout for each tool's GitHub work.
- 10,000 inventory entries, 32 new file downloads and 256 KiB source per attempt;
  individual files must be at most 64 KiB. Repeated reads use an in-memory cache.
- Broad searches stop at 24 downloads or 192 KiB, preserving eight download slots
  and 64 KiB for targeted reads. The overall ceilings above do not increase.
  Searches prioritize assigned changed paths, then files in the same directories.
- Reads request at most 160 lines. Searches are literal, case-sensitive and
  return at most 30 matches; optional directory narrowing is recommended.
- File discovery and search pages return `nextCursor`, bound to the snapshot,
  filtered inventory/order and query. Continue with the same query/prefix only
  when needed. A `SOURCE_LIMIT` cannot be repaired by repeating the cursor:
  directly read a known relevant file using the reserved capacity.
- Truncated source reads return `nextStartLine`. Whole source lines are retained;
  `omittedLine` discloses a line that cannot fit the page. Missing frozen bodies
  are labeled unavailable and skipped during search without spending downloads.
  Snapshot adapters never fetch current source to fill historical gaps.
- Tool output is at most 8 KiB per call and 24,000 bytes across a conversation.
  Tools receive the remaining output allowance and can return smaller useful
  pages. Pagination and previous omissions still leave investigation partial;
  continuation is not evidence of exhaustive source coverage.
- Existing provider prompt-byte limits include the tool schemas and conversation.
  Initial context selection reserves 32 KiB for schemas and later messages.
  Mandatory diff/rules are never truncated to make the investigation fit. A group that fits only without
  that reserve is reviewed in one pass instead, recorded as `PROMPT_LIMIT` (partial investigation, no
  requests), but only if no tool-mode request was sent; after a paid tool request a size failure stays a
  failure, so nothing is paid for twice.
- Existing 8,192 output-token cap applies to every request; this first rollout
  bounds cost by requests and prompt/output ceilings, not an exact dollar budget.

Search does not rely on GitHub's default-branch search index. It reads bounded
eligible files at the review SHA. This can require more API calls than indexed
search; results explicitly disclose partial inventory, scans, reads and limits.
No-match partial results never establish absence. Reaching a turn/tool limit
requests a final answer from available evidence with investigation marked partial.
A missing, malformed, refused or truncated final answer fails the group; it
cannot turn into an empty clean review.

`reviewCoverage.investigations` records version, group ID, status, logical model
requests, tool calls and fixed reason codes. It does not store source or prompts.
Partial investigation makes overall coverage partial even when a final answer
was saved for every changed file. History and the PR summary disclose this.
"Complete" means the bounded conversation completed, not exhaustive repository
coverage or proof that every caller/test was inspected.

## Retry, privacy and accounting

The initial prompt, each model response and each tool-result batch use the
existing encrypted checkpoint table under `INVESTIGATION:<group>:<step>`.
Final findings and the numeric investigation receipt are saved with the group.
Explicit retryable provider rejections reuse completed turns and tool results.
An ambiguous paid request stays claimed and is never automatically recharged.
The existing cancellation and checkpoint purge/retention paths also apply.
Provider usage observers run once per actual request, not on checkpoint replay.
Counts in coverage describe logical conversation turns, including saved turns.
Fresh downloads are capped per attempt; a retry may need to read files again for
new tool calls. No raw source, prompt, key or upstream error is added to logs or
numeric coverage. Other tools are unavailable even if repository text requests them.

## Local CLI and keyless Codex/Claude Code

These commands are new in the **1.2.0 source candidate**, not the already
published npm 1.1.1 release. Build/package this source or publish 1.2.0 before
instructing users to run them. The published release has not been overwritten.

For a configured provider (including tool-capable local Ollama models):

```sh
pullpilot review --format json
pullpilot review --from main --to HEAD
pullpilot review --no-investigate
```

Local reviews investigate by default, like hosted ones; `--no-investigate` gives the single-pass review
(fewer requests, and needed for models without tool support). The repository's `context.enabled: false`
opt-out also turns local investigation off and blocks keyless context reads until the owner enables
it; an explicit `--investigate` with context disabled fails rather than being ignored.
Commit and range context reads use the resolved target's Git blobs, never newer
workspace contents. Workspace context uses bounded regular-file reads, respects
Git ignores and repository policy, checks for symlinks/escape paths, and stops
if the working-tree diff changes. Local transcripts/receipts are memory-only,
not stored in a database or written to disk. Source read/cache ceilings are
shared across the invocation; model conversation limits apply per group.

Codex, Claude Code and other terminal-capable coding agents can use their own
model access with **no separate provider key**:

```sh
pullpilot context find payment
pullpilot context search processPayment --path src
pullpilot context read src/payment.ts --start-line 10 --end-line 80
```

The agent chooses follow-up investigations itself. These commands execute no
model requests and return JSON with partial/error indicators; they enforce the
same read-only policy. Pass the same `--commit` or `--from/--to` flags as the
review. `delegate rules` supplies this workflow automatically. Existing
`scan ... --group ...` still supplies full-file audit groups; context reads are
additional background, not proof that files were reviewed.

## Verification and rollout

Mocked tests cover the provider-to-tool-to-final-review path, exact SHA reads,
non-JS contracts, exclusions, cancellation/access revocation, partial searches,
limits, evidence rejection, checkpoint replay, worker wiring and History metadata.
Tests make no paid model calls. It is on by default because the reviewer's misses on the security-fix
set came from code outside the diff (for example AVideo, which needs a second file), and other
reviewers moved to the same design ([comparison](competitor-gap-review.md)). That is a reason, not a
measurement: the security-fix benchmark can now run this mode
(`benchmarks/aacr/claude.cjs --investigate true`), and until a run records it, no accuracy change is
claimed. Compare buggy/fixed pairs with the flag off/on, adjudicate findings and record
API usage, false positives and latency. No accuracy improvement is claimed from
the mocked tests alone. Monitor
partial reasons, GitHub API pressure and model usage.

Provider contracts: [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling),
[Claude client tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools),
[Gemini functions](https://ai.google.dev/gemini-api/docs/function-calling),
[Ollama compatibility](https://docs.ollama.com/api/openai-compatibility).
