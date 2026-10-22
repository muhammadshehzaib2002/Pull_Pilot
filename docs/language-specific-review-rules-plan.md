# Language-specific review rules and path-based selection

Status: planned; implementation has not started.
Created: 2026-10-23.

## Goal

Give each reviewed file the relevant built-in language/file-type checks and
owner-defined path rules. Use the same deterministic resolver for hosted reviews,
the standalone CLI and coding-agent delegation. Preserve existing review evidence,
security scans, prompt budgets, file coverage and paid-request recovery.

This plan covers the language-specific rules gap identified in the Alibaba
comparison. Tool-driven investigation, full-repository audits, MCP and provider
expansion are separate projects.

## Current implementation

- `apps/backend/src/services/ai/providers/base.provider.ts` builds shared review
  instructions and appends a flat list of custom guidelines.
- `apps/backend/src/services/config.service.ts` parses `.aipr.yml`; guidelines
  currently apply to the whole review.
- `apps/backend/src/services/rules.service.ts` combines file guidelines and
  dashboard rules. Dashboard rules support model, deterministic and combined
  enforcement, but do not have path selectors.
- `apps/backend/src/services/grouped-review.service.ts` supplies the same rule
  list to every group. Related files may use different languages or formats.
- `packages/cli/lib/engine.cjs` and `delegate.cjs` reuse shared policy but do not
  resolve language packs or per-file rules.
- Hosted reviews already freeze grouped inputs and paid answers. New rule
  resolution must become part of that saved input, not be recomputed on retry.

## Delivery phases

Each phase should have its own implementation commit or PR, focused checks and
completion evidence appended to this document. All phases below are pending.

| Phase | Deliverable | Depends on |
| --- | --- | --- |
| 1 | Shared rule model, registry and deterministic resolver | Existing pipeline |
| 2 | Initial language rule packs | Phase 1 |
| 3 | Path-scoped repository configuration and dashboard storage | Phase 1 |
| 4 | Hosted, local and delegated review integration | Phases 2-3 |
| 5 | Rule inspection, editor and review visibility | Phase 4 |
| 6 | Infrastructure, configuration and additional language packs | Phases 2, 4 |
| 7 | Quality evaluation, release documentation and staged rollout | Phases 5-6 |

## Phase 1: shared rule model and resolver

Create a provider-independent module under
`apps/backend/src/services/review-rules/`. Define stable pack/rule IDs, versions,
source, selectors and resolved per-file rule sets. Keep the registry importable
without Prisma, Redis, GitHub or network access so the CLI can ship it.

Resolution contract:

- Normalize repository-relative paths to `/`; reject absolute and traversing
  selector inputs. Preserve case and use documented case-sensitive glob matching
  consistently on Windows and Linux.
- Prefer exact/special file patterns over broad extension mappings. For example,
  `.github/workflows/*.yml` receives workflow rules rather than only generic YAML
  rules. Allow explicitly declared pack composition and deduplicate rule IDs.
- Unknown file types receive shared review policy and an explicit generic
  fallback reason. File recognition does not imply language-level parsing.
- Existing global guidelines stay global. All matching scoped owner rules are
  additive; excludes win within a rule, and array order is preserved. There is
  no implicit first-match replacement of global policy or scanner behavior.
- Bound pack size, selector count, rule text and total resolved prompt bytes.
  Specify these limits before wiring the resolver into paid requests.

Acceptance: fixture tests prove exact-file precedence, extension fallback,
overlapping selectors, duplicate elimination, path normalization and stable
resolution. Resolving a file performs no model request or code execution.

## Phase 2: initial language rule packs

Author concise packs for JavaScript/TypeScript, Python, Java, Go and Rust. Keep
JavaScript and TypeScript in one composed family unless a check needs a separate
language distinction.

Cover concrete correctness and security concerns appropriate to each language:
async execution and cleanup, null/optional values, resource lifetimes, error
handling, concurrency, injection boundaries and language-specific unsafe APIs.
For example, Java checks should distinguish documented nullable values from
unsupported null assumptions; Go checks should consider error paths and context
cancellation; Rust checks should distinguish ordinary safe code from actual
unsafe-boundary or lifecycle defects.

Each rule needs an ID, rationale, supported trigger, buggy example, fixed control
and an explicit non-trigger example. A pack provides investigation guidance;
it does not make every preferred practice a mandatory defect. Shared evidence
requirements and severity definitions remain authoritative. Owner rules may
explicitly require additional conventions.

Acceptance: every pack has paired fixtures and a reviewed size budget. Rule
selection tests verify that unrelated language instructions are absent. Author
project-specific wording; record attribution and notices for any reused material.

## Phase 3: path-scoped configuration and rule storage

Extend `.aipr.yml` with an additive `review_rules` block. The following is the
proposed configuration contract, not a currently supported setting:

```yaml
guidelines:
  - Never log credentials or personal data.

review_rules:
  version: 1
  builtin_packs: true
  scoped:
    - id: payment-idempotency
      include:
        - "services/payments/**/*.ts"
      exclude:
        - "**/*.test.ts"
      guideline: Repeated payment requests must preserve the same idempotency key.
    - id: workflow-permissions
      include:
        - ".github/workflows/*.{yml,yaml}"
      guideline: Declare the minimum GitHub token permissions required by the job.
```

Use the repository's existing glob library and document brace expansion and
root/nested matching. Cap selector counts and lengths. Invalid new selectors or
unsupported rule versions must produce an actionable configuration error before
model dispatch; never silently broaden a scoped rule to all files. Preserve
legacy behavior when the new block is absent. The production rollout flag still
controls whether built-in packs are active.

Add optional include/exclude selectors to dashboard `RepositoryRule` records,
validation, API types and finding-to-rule conversion. An absent scope preserves
the existing repository-wide behavior. Apply scope to both model instructions
and deterministic rule checks; distinguish no matching files from a completed
clean deterministic check. Preserve existing audit and revision protections.

Hosted PR reviews must continue reading configuration from the base commit;
push reviews use the pushed commit. Local reviews retain their documented
working-tree configuration source and disclose it during inspection. Dashboard
rules remain owner-authored and tenant-scoped.

Acceptance: parser/API tests cover backward compatibility, invalid settings,
scope enforcement, disabled rules, concurrent edits and trusted config refs.
Provide an additive Prisma migration and test old records with no scope.

## Phase 4: integrate all review execution modes

Resolve rules for every admitted changed file after existing diff filtering.
For a mixed-language group, render shared policy once and clearly associate
each pack and owner rule with its target files. Reuse identical pack text within
the group without losing per-file applicability. Background context alone must
not make an unrelated rule apply to a finding's subject file.

- Hosted: connect the resolver to the worker and grouped-review service. Freeze
  resolved text, matching paths, pack versions and hashes before the first paid
  call. Keep the saved payload encrypted; expose only bounded rule metadata.
- CLI: use the same resolver in direct reviews. Include pack assets in the
  standalone archive and verify installation outside the checkout. The current
  build script follows TypeScript imports only, so explicitly support asset
  copying or use compiled TypeScript pack data.
- Delegation: extend `pullpilot delegate rules` with optional target paths and
  return the same resolved rules. Update Claude Code, Codex and Cursor review
  instructions to request rules for the files being reviewed.
- Recovery: reuse frozen rule inputs after rule edits or application upgrades.
  Old checkpoints retain their original flat rules; never silently attach new
  packs to already-dispatched work or replay an ambiguous paid request.

Keep complete diffs and mandatory owner rules within existing prompt budgets.
If the resolved mandatory input cannot fit, stop before dispatch with an
actionable size error. Do not silently truncate rules, inflate platform limits,
or split groups into extra model calls without an explicit budgeted design.
Built-in packs add no separate model call. Preserve cancellation, file coverage,
security checks and finding deduplication.

Acceptance: mocked-provider integration tests verify exact supplied rules for
mixed groups, ignored paths, renames and deletions, unchanged context, retries,
legacy checkpoints and all supported provider adapters. Define new-path matching
for renames and old-path matching for deleted files. The CLI package smoke test
must verify pack availability and rule parity without live AI requests.

## Phase 5: inspect, edit and explain rule selection

Add `pullpilot rules check <path> [--format text|json]`. Show the detected file
type, selected packs/versions, matched global/scoped rules, configuration source,
exclusions, fallback reasons and prompt-size estimate. This command is read-only
and makes no model call. Delegation preview should list selected pack IDs too.

Extend the dashboard rule editor with optional include/exclude paths, validated
examples and a repository-authorized path preview. Expose bounded rule-selection
metadata in review details so users can understand which checks guided each
file. Do not expose encrypted prompts, secrets or other tenants' rules through
inspection responses. Old reviews without this metadata should say unavailable.

Acceptance: CLI/API/UI checks cover selector errors, empty matches, authorization,
old records and editing round trips. Preview and execution use the same resolver;
the UI must not implement its own matching algorithm. Model-applied rule guidance
must not be displayed as a deterministic PASS or proof of complete analysis.

## Phase 6: expand file-type coverage

Add dedicated packs for Terraform, GitHub Actions workflows, Dockerfiles,
package manifests and general YAML/JSON configuration. Include shell and SQL
files in this phase if their fixture coverage and prompt budgets meet the same
release gates; otherwise leave them explicitly pending. Additional languages
such as Kotlin and C/C++ follow the same pack contract in later increments.

Keep configuration checks specific: workflow token permissions and untrusted
input interpolation; Terraform exposure and lifecycle changes; Docker build and
runtime behavior; manifest/runtime incompatibilities. Do not duplicate existing
dependency advisory or secret scanners as unsupported model claims.

Acceptance: every released file type has exact-path/extension resolution tests,
buggy/fixed controls and non-trigger examples. Confirm workflow-specific rules
do not leak into ordinary YAML and manifest rules do not apply to every JSON file.
Publish an accurate supported-pack matrix; generic review is not a claim of a
dedicated pack for every language.

## Phase 7: evaluate and release

First run offline resolver, parser, worker, checkpoint, scanner, API, frontend,
delegation and standalone-package checks appropriate to the changed components.
Use disposable databases for migration/integration checks and disclose skips.
Run production builds and `git diff --check` before release.

Prepare a frozen, versioned evaluation panel containing buggy/fixed pairs and
mixed-language PRs. Separate development fixtures from a previously unused
holdout. Compare the existing flat-rule pipeline with the candidate using the
same model/provider and input snapshots. Record failures and unattempted cases,
finding precision/recall, false warnings on controls, duplicates, latency, prompt
size and token usage. Audit findings and remedies against source; keyword matches
and instruction-presence tests cannot establish review accuracy.

Live evaluations are a separately scheduled implementation task: they consume
provider quota and must have a recorded run budget and failure/retry policy.
Creating or merging this plan does not execute paid evaluations. Freeze numerical
quality/cost gates before candidate dispatch; do not choose thresholds after
seeing results or claim improved detection from offline tests alone.

Release sequence:

1. Deploy additive database changes and a compatible reader before scoped-rule
   writers. Drain old workers before enabling the new saved-plan format.
2. Validate the resolver in shadow mode without changing model prompts or
   dispatching extra requests. Compare selection and prompt-size receipts.
3. Enable packs for an explicit canary cohort behind an operator-controlled flag,
   initially with legacy behavior as the default for other repositories.
4. Inspect invalid configuration, prompt rejection, review failure, latency and
   evaluation results. Expand only after the recorded gates pass.
5. Publish configuration, supported-pack, migration and CLI/plugin instructions.
   Keep baseline behavior available while the rollout is being assessed.

Rollback: disable new resolution for newly planned jobs; already frozen jobs
continue with their saved rules. Leave additive schema fields readable. Do not
drop scope fields while new scoped records exist or silently execute them with
an older worker that would treat them as repository-wide rules.

Acceptance: publish phase completion evidence and a reproducible evaluation
report with limitations. No phase is complete solely because documentation or
rule text exists; its execution paths and listed checks must be verified.

## Completion checklist

- [ ] Phase 1: shared resolver and matching contract verified.
- [ ] Phase 2: initial language packs and paired controls reviewed.
- [ ] Phase 3: scoped config, persistence and migration verified.
- [ ] Phase 4: hosted/CLI/delegated integration and frozen-input recovery verified.
- [ ] Phase 5: inspection command and dashboard visibility verified.
- [ ] Phase 6: infrastructure/configuration packs verified.
- [ ] Phase 7: quality gates, documentation and rollout evidence recorded.

## Reference design

Alibaba source is a comparison reference; its matching semantics are not the
contract for Pull Pilot. This plan deliberately keeps existing owner guidelines
additive and keeps security probes independent of prompt-pack selection.

- [Pinned built-in rule mapping](https://github.com/alibaba/open-code-review/blob/375f64cd6f67a48a135da83cfcf59c52669a09cb/internal/config/rules/system_rules.json)
- [Pinned custom-rule documentation](https://github.com/alibaba/open-code-review/blob/375f64cd6f67a48a135da83cfcf59c52669a09cb/pages/src/content/docs/en/review-rules.md)
- [Existing grouped-review design](grouped-review-plan.md)
- [Existing configuration reference](aipr-config.md)
- [Existing CLI release process](cli-release.md)
