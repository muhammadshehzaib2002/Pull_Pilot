# Pull Pilot CLI 1.1.0

Published 2026-10-24 from source commit
`101af1fe1170e51955dab111a2e807bde644fd6f`, tag `cli-v1.1.0`.

- [Release](https://gitlab.com/muhammadshehzaib/pull_pilot/-/releases/cli-v1.1.0)
- [Archive](https://gitlab.com/muhammadshehzaib/pull_pilot/-/releases/cli-v1.1.0/downloads/aipr-cli-1.1.0.tgz)
- [Checksums](https://gitlab.com/muhammadshehzaib/pull_pilot/-/releases/cli-v1.1.0/downloads/SHA256SUMS)
- [Successful Linux release pipeline](https://gitlab.com/muhammadshehzaib/pull_pilot/-/pipelines/2984347348)

Archive size: 194,315 bytes. Verified anonymous download SHA-256:

```text
1559c01773b9f51a996cd9d6f43e23ce554fef6f62deefa34358722c020e9330
```

## Changes

- `pullpilot scan [path] [--group <id>] [--format text|json]` prepares full-file
  audits with Claude Code or Codex, including unchanged tracked files and
  non-ignored untracked files. `delegate scan` is an alias.
- A manifest records pending coverage and explicit skip reasons. Groups supply
  complete numbered source and resolved owner/language rules. Full-file rules
  permit findings on unchanged lines. No provider API key or model call is
  involved in scan preparation; the host agent performs the audit.
- File/path/size limits and sensitive/generated/binary/symlink exclusions are
  documented in the CLI README. Group IDs change with source, configuration or
  CLI version. No source or completed-review checkpoint is persisted.
- Added the full-project agent skill and Claude Code `/pull-pilot:scan` command.
- Empty/whitespace diffs now produce no file chunks. Clean delegated previews
  return `files: []` rather than a fabricated `unknown` file.

## Validation

48 CLI tests, five publisher tests and external-install package smoke checks
passed locally and in the Linux publishing pipeline. Nine backend diff-filter
tests also passed. Scan tests exercise unchanged/untracked input, directory and
file scopes, original coordinates, owner/language rules, explicit exclusions,
size budgets, stale group rejection, external symlinks and invalid arguments.
No live AI requests were made. A plan is not an assessment of review quality.

The exact published archive was downloaded anonymously, checksum-verified and
installed globally on Windows. In a clean repository outside the checkout, the
installed v1.1.0 selected unchanged files and returned a numbered source group
with full-file rules, with provider keys cleared. Its clean delegated preview
returned `files: []`. The installed command's version was verified as `1.1.0`.

The website download is pinned to these verified bytes; the original 1.0.0
release and its verification record remain unchanged.
