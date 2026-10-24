# Hosted code investigation (first rollout)

The opt-in Claude reviewer can request additional repository information while
reviewing a group, rather than relying only on preselected JS/TS import context.
This is implemented with Claude's native tool-use messages. The existing diff,
rules, related context and final changed-line evidence checks remain in force.

## Enable

Set `REVIEW_INVESTIGATION_ENABLED=true` in the worker deployment environment.
The production Compose file passes it to both API and worker containers. It is
false by default. The saved review plan freezes this choice for that job; old
plans and providers other than `CLAUDE` retain single-pass review. The repository
must also have `context.enabled: true` in its effective `.aipr.yml` configuration.
Use the existing Claude key in the user's vault. Delegated local reviews and the
published npm package are not changed or republished by this backend rollout.

Deploy backend, worker and web together; there is no database migration. Cancel
in-flight investigations if an immediate stop is needed. Disabling the flag
affects newly planned jobs, not the frozen choices of jobs already in progress.

## Flow

1. Existing grouping and owner-rule resolution freeze the input.
2. Claude receives the diff, context and three tools: `find_files`, `search_code`
   and `read_file`.
3. The worker executes read-only requests against the exact frozen HEAD SHA.
4. Each tool result is sent back as an untrusted native tool-result message.
5. Claude returns the usual schemaVersion 2 findings. Only assigned changed
   lines may be cited as finding references. Additional code is background.
6. Existing finding normalization, evidence validation and comment delivery run.

There is no shell execution, file editing, arbitrary URL fetching, test execution
or model-selected repository/ref. Reads recheck job status and active ownership.
Files must be regular source/contract/documentation blobs from the same commit's
tree. Sensitive and hidden paths, repository ignores, symlinks, submodules and
generated directories are excluded. Source extension eligibility is broader than
the JS/TS import graph (including Python, Java, Go, Prisma and schema files).

## Budgets and incomplete results

- At most four investigation model requests and one final request per group.
- At most 12 tool calls; oversized tool batches fail without execution.
- A 120-second per-group investigation deadline, bounded by the job deadline.
- A 10-second timeout for each tool's GitHub work.
- 10,000 inventory entries, 32 new file downloads and 256 KiB source per attempt;
  individual files must be at most 64 KiB. Repeated reads use an in-memory cache.
- Reads request at most 160 lines. Searches are literal, case-sensitive and
  return at most 30 matches; optional directory narrowing is recommended.
- Tool output is at most 8 KiB per call and 24,000 bytes across a conversation.
- Existing provider prompt-byte limits include the tool schemas and conversation.
  Initial context selection reserves 32 KiB for schemas and later messages.
  Mandatory diff/rules are never truncated to make the investigation fit.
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

## Verification and rollout

Mocked tests cover the provider-to-tool-to-final-review path, exact SHA reads,
non-JS contracts, exclusions, cancellation/access revocation, partial searches,
limits, evidence rejection, checkpoint replay, worker wiring and History metadata.
Tests make no paid model calls. Before broad enablement, compare a small set of
known buggy/fixed PR pairs with the flag off/on, adjudicate findings and record
API usage, false positives and latency. No accuracy improvement is claimed from
the mocked tests alone. Enable on a small worker deployment first and monitor
partial reasons, GitHub API pressure and model usage.

Provider contract: [Claude client tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools).
