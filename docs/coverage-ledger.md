# Coverage ledger

`pullpilot scan` only prepares a full-project audit; the coding agent does the reading.
The ledger records what was actually handed out and marked, so coverage is a fact in a
file, not a claim in a chat.

## Where it lives

`<repo>/.pullpilot/ledger.json`. The folder writes its own `.gitignore` (`*`), so it never
appears in `git status`, and scans skip `.pullpilot/`. `PULLPILOT_LEDGER=<file>` moves the
file. The ledger stores hashes, statuses, reasons and counts, never source code.

Per file: `sha256` (hash when last handed out or marked), `status` (`pending` | `reviewed` |
`skipped` | `failed`), `reviewedSha256` (hash at the last `reviewed` mark), `groupId`, `runId`,
`findings`, `reason`, `at`. Per group: files and hashes handed out, run id, outcome.

A file counts as reviewed only while its current hash equals `reviewedSha256`. Edit it and it
becomes stale again.

## Commands

| Command | Does |
| --- | --- |
| `scan --group <id>` | Hands the group out and records its files and hashes. |
| `ledger mark <group> --reviewed [--findings n or a.js=2,b.js=0]` | Marks the group's files reviewed at the handed-out hash. |
| `ledger mark <group> --skipped <reason>` / `--failed <reason>` | Records why not. A reason is required. |
| `ledger status [path] [--json]` | Reviewed X of Y; lists never-reviewed, stale, handed-out-but-unmarked, failed, skipped (with reasons) and excluded files. `fullCoverage` is true only when every reviewable file is reviewed at its current content. |
| `scan --resume` | Leaves out files already reviewed (or skipped) at the same hash. |
| `scan --changed-only` | Like `--resume`, and re-queues unchanged files that import a changed file (one hop, relative JS/TS imports only). |

`mark` refuses a group that `scan --group` never handed out (unknown id, or a prefix shorter
than 8 characters). Group ids from a `--resume` plan are remembered until marked, because
marking changes what the next resume plan contains. A remembered group whose files changed
since planning is refused.

## Limits and paging

A run selects at most 2000 files and 16 MiB (`limits` in the manifest). Files over those
limits are not dropped quietly: the manifest gets `paging` (count and message), the text plan
prints "NOT SELECTED THIS RUN", and those files stay never-reviewed in `ledger status`. With
`--resume`, reviewed files take no slot, so each run reaches the next page. Repeat plan, read,
mark, until the plan has no pending files.

## Writes are safe

Every write takes a lock (`ledger.json.lock`, cleared when older than 30 s), reads, changes and
replaces the file by atomic rename after fsync. Two runs at once never lose an update. A ledger
that is not valid JSON stops the command and is never overwritten.

## Limits of the design

- The ledger trusts the agent's `mark`; it proves the group was handed out, not that it was read well.
- Dependents use a regex over relative JS/TS imports, one hop. Other languages re-queue only changed files.
- `ledger status` hashes the whole tree, so it reads every eligible file.
- Files excluded by policy (too large, binary, sensitive) are listed, never counted as reviewed.
