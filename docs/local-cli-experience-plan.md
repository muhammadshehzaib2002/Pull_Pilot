# Local CLI and agent experience implementation plan

## Outcome

A developer installs the standalone CLI, runs `pullpilot agents install all` in
their project, then asks their coding agent to review with Pull Pilot. The agent
uses `pullpilot delegate review --json`, reads bounded groups with their rules,
and reports findings and actual reviewed/skipped/pending coverage. No GitHub
connection or separate provider key is needed for this delegated path.

## Implementation sequence and acceptance criteria

1. **One delegated-review entry point.** Add `delegate review` with readable text,
   JSON and Markdown manifests and `--group` source/rule payloads. Use the existing
   deterministic diff grouping. Group IDs must change when source, rules or
   conventions change. Preserve direct provider-backed `review` and legacy
   `delegate preview` JSON compatibility. Preparation never claims a completed
   review or automatically edits source.
2. **Readable planning and scans.** Show group membership, grouping rationale,
   approximate source tokens, explicit exclusions and next steps. Label byte/4
   estimates as heuristics excluding policy/context overhead. Add bounded scan
   preparation progress on stderr, with automatic progress only for human TTY
   output and explicit `--progress` / `--no-progress` controls.
3. **Consistent reports.** Accept `--json`, `--markdown` and
   `--format text|json|markdown`. `--output <directory>` saves `report.json` and
   `report.md`; combined `--json --markdown` requires that directory and leaves
   stdout valid JSON. Check output conflicts before provider calls, keep stdout
   machine-readable, and refuse existing reports rather than overwrite them.
   Distinguish delegated preparation from real provider review results.
4. **Installable first-party integrations.** Package maintained skills and
   rules inside the npm archive. Add project-scoped `agents install
   codex|claude|cursor|cline|all`, `--dry-run` and explicit `--force` for replacing
   conflicting integration files. Detect conflicts and symlinks before writing;
   preserve unrelated settings and instructions. Codex uses `.agents/skills`,
   Claude `.claude/skills`, Cline `.cline/skills`, and Cursor a discoverable
   `.cursor/rules/pullpilot.mdc`. Update marketplace/plugin paths and documented
   GitLab installation. Installation is not a public marketplace listing.
5. **Skills and documentation.** Skills route ordinary review requests to the
   delegated command, direct-provider requests to `review`, and full-project
   requests to `scan`. Full audits include unchanged lines. No auto-fixes unless
   requested; incomplete groups/exclusions remain visible. Make all instructions
   self-contained in the installed package, and replace the long-prompt setup
   with a short request. Keep the existing plugin entry points compatible.
6. **Validation and delivery.** Run CLI behavior tests against temporary repos,
   installer conflict/symlink/idempotence tests, source/group staleness checks,
   report/coverage tests, skill frontmatter validation, and external archive
   install smoke tests. Exercise the no-key delegated workflow from the installed
   archive, not a workspace link. Build an installable release archive; record
   which vendor integrations were format-validated versus actually launched.

## Boundaries

No autonomous agent subprocesses, provider calls, credential changes, npm
publication, live production deployment or global-agent settings changes are
needed to implement and validate this experience. Agent activation is subject
to the host's discovery settings and a new session/reload. A successful manifest
is source preparation, not evidence that any file was reviewed. Existing
`.aipr.yml` owner rules, exclusions, provider behavior and repository access
boundaries remain authoritative.

## Documentation checked

- [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins)
  (existing Codex compatibility manifest remains supported).
- [Claude Code plugins](https://code.claude.com/docs/en/plugins).
- [Cursor project rules](https://prod.cursor.com/docs/rules).
- [Cline skills](https://docs.cline.bot/customization/skills).

This plan is stored before implementation. Completion and exact validation
results will be recorded below when the work is finished.
