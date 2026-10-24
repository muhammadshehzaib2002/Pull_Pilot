# Language-specific guidance and path-scoped owner rules

The hosted worker, standalone CLI and delegated reviewer use the same resolver.
Built-in packs guide investigation; owner rules are binding for their matching
files. Selection is not a deterministic PASS or a guarantee that every defect
was found. Existing security scanners run independently.

## Enable packs

Set `REVIEW_RULE_PACKS_MODE=shadow` on the backend and worker first, then `on`
after evaluation. Default: `off`. Production Compose forwards this to both
services. `REVIEW_RULE_PACKS_REPOSITORIES` optionally limits packs to a
comma-separated list of internal repository IDs; blank allows all. An allowlist
without a matching ID also disables CLI packs; leave it blank for local reviews.
The allowlist does not change owner rules.

Repositories opt in separately through their existing configuration file:

```yaml
guidelines:
  - Never log credentials or personal data.
review_rules:
  version: 1
  builtin_packs: true
  scoped:
    - id: payment-retries
      include: ["services/payments/**/*.ts"]
      exclude: ["**/*.test.ts"]
      guideline: Repeated payment requests must preserve the same idempotency key.
```

Omitting `review_rules` preserves existing flat guidelines. Within a valid block,
`builtin_packs` defaults to true and `scoped` to an empty list. Setting
`builtin_packs: false` retains scoped rules while disabling packs. Shadow mode
records candidate packs and rule-byte estimates without sending their guidance
to the model. Scoped owner rules apply in all modes.

Hosted PRs read configuration at their pinned base commit; pushes use their head
commit. Local reviews use working-tree configuration. Changes in a PR's own
configuration take effect after reaching the target branch.

## Matching and limits

Paths are repository-relative and case-sensitive on all operating systems.
Globs use `/`, `*`, `**`, `?`, character classes and brace alternatives such as
`**/*.{ts,tsx}`. Dot directories are included. Negation and extglob operators are
not supported; use `exclude`. Inspection accepts Windows path separators and
normalizes them. Absolute paths, traversal, control characters and malformed
glob brackets are rejected.

All matching scoped rules apply in declaration order. Excludes win within that
rule; global guidelines stay global. Dashboard rules support the same optional
include/exclude lists for model, deterministic or combined enforcement. Empty
dashboard lists mean repository-wide scope. A scoped deterministic rule with no
matching added lines is SKIPPED, not a clean scan. Disabled rules do not run.

Limits: 50 configuration rules, 20 include and 20 exclude globs per rule, 256
characters per glob, 120-character unique IDs and 2,000-character guidelines.
Invalid new settings fail before model dispatch instead of broadening scope.
Resolved owner instructions and active pack text are capped at 24 KiB per group.
Existing complete-diff and provider prompt limits remain. Mandatory input that
does not fit is rejected, never silently truncated. Packs add no separate model
call and do not increase the existing group count.

## Supported packs

| Pack | Files | Main guidance |
| --- | --- | --- |
| JavaScript/TypeScript | js, jsx, ts, tsx, mjs, cjs, mts, cts | Async order, shared state and trust boundaries |
| Python | py, pyi | Resource cleanup and mutable defaults |
| Java | java | Null contracts, resource ownership and concurrency |
| Go | go | Errors, resources, cancellation and channels |
| Rust | rs | Unsafe boundaries, supported failures and lock lifetime |
| PHP | php, phtml | Query trust boundaries and resource ownership authorization |
| Kotlin | kt, kts | Coroutine cancellation and supported nullability |
| C/C++ | c, h, cc, cpp, cxx, hpp, hxx | Buffer bounds and object lifetime |
| C# | cs | Async resource lifetime and parameterized queries |
| Ruby | rb, rake, Rakefile, Gemfile | Shell arguments and model ownership scope |
| Swift | swift | Actor/UI isolation and optional input contracts |
| SQL | sql | Migration data compatibility and mutation scope |
| GraphQL | graphql, gql | Client/schema compatibility and null propagation |
| Prisma | prisma | Relation deletion lifecycle and constraint scope |
| Protocol Buffers | proto | Field numbers, wire compatibility and enum identity |
| Shell | sh, bash | Expansion/operand boundaries and failure flow |
| Terraform | tf, tfvars, tofu | Exposure and stateful lifecycle changes |
| GitHub Actions | `.github/workflows/*.{yml,yaml}` | Shell interpolation and privileged execution |
| Dockerfile | Dockerfile, Dockerfile.*, *.Dockerfile | Stage artifacts and credential persistence |
| Manifests | package.json, Cargo.toml, pom.xml, go.mod, pyproject.toml, composer.json | Runtime/deployment and dependency placement contracts |
| YAML/JSON | yaml, yml, json, json5 | Consumer/schema mismatches and duplicate keys |

Special workflow and manifest mappings take priority over generic YAML/JSON.
The first matching pack wins; its rules appear once per group with explicit
target files. Renames use the destination path; deletions retain the original
path from Git's diff. Unsupported types use shared policy and a fallback reason.
These 21 packs include 11 added in the current source candidate. Rebuild/reinstall
the CLI to use new pack data; they are not added to an existing npm installation
by pushing Git commits. Publication and production rollout are separate steps.

Each shipped rule has original authored buggy, fixed and non-trigger examples.
These are fixture data, never executed by the reviewer. Packs are not parsers,
type checkers or proof of language-wide analysis.
Automatic context discovery is a separate feature: see the language/limits table
in [context discovery](context-discovery.md). A PHP checklist, for example, does
not imply a PHP autoloader or full PHP symbol graph.

## Inspect and edit

```powershell
$env:REVIEW_RULE_PACKS_MODE = 'on'
pullpilot rules check src/Main.java
pullpilot rules check src/Main.java --format json
pullpilot delegate rules -- src/Main.java src/payment.go
```

Inspection makes no model request. Output includes configuration source,
pack IDs/versions, matched scoped rules, unmatched/excluded IDs, fallback reasons
and estimated rule bytes. Excluded IDs are capped at 20 per file;
`excludedRuleCount` gives the full count. Byte estimates exclude shared policy,
diff, context and provider overhead; they are not token or price estimates.

Without explicit paths, `delegate rules` resolves the selected changed files
using the same target flags as `delegate preview`. Preview includes pack IDs.
The CLI still excludes dashboard-only rules and hosted context indexes.

The dashboard editor supports path selectors. Save changes before using its
saved-rule inspector. The authenticated endpoint is
`GET /api/repositories/:repoId/rules/check?path=src/Main.java`; it verifies current
repository access and ownership before fetching default-branch configuration
at a pinned SHA. A real PR can use a different pinned base SHA. Finding-to-rule
proposals accept selectors and retain explicit confirmation.

History exposes identifier-only receipts under `metadata.reviewRules`; old
reviews say unavailable. Receipts contain no prompts, rule wording or secrets.
Resolved text and hashes are frozen in the encrypted review plan before model
dispatch. Retries reuse these inputs after edits or upgrades. Legacy saved
plans retain their original flat rules.

## Deploy and roll back

1. Apply `20261030000000_scoped_review_rules` through the existing migration
   process and regenerate Prisma Client. Its new string arrays have empty
   defaults, preserving repository-wide scope for existing records.
2. Drain old workers and deploy the API, worker and dashboard together. Old
   workers do not enforce selectors and must not process scoped records.
3. Rebuild/reinstall the CLI archive and refresh plugin instructions. Compiled
   pack data ships without requiring a backend checkout.
4. Start with shadow mode and selected repository IDs. Inspect selection and
   prompt receipts, then enable canaries after recorded quality gates pass.

Rollback packs by setting mode to off for newly planned reviews. Frozen reviews
continue with their saved inputs. This does not disable owner scopes. Retain the
additive schema and a scope-aware worker while scoped records exist; an older
worker could incorrectly broaden their scope. Committing this feature does not
apply production migrations or deploy services.

See the [implementation record](language-specific-review-rules-plan.md) for
verification, evaluation limits and remaining operational rollout work.
