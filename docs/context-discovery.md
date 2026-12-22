# Repository context and unchanged callers

The context engine inspects imports from eligible unchanged JavaScript/TypeScript,
Python, Go, Java and Kotlin files as well as changed files. This lets a review of `payment.service.ts` include
an unchanged `webhook.ts` that imports it, tests importing either file, and likely
related tests found by filename within the same package.

Discovery and AI prompt selection have separate limits. Indexing a file does not
mean sending that entire file to the AI. Selected caller, test, and dependency
contents are background evidence; findings still belong on changed lines.
Import relationships do not prove that a specific function is called or that a
test covers a particular behavior.

Function-level callers, tests and sibling implementations are described in
[call-graph.md](call-graph.md).

## Selecting sections within related files

Related JavaScript/TypeScript files that do not fit whole are selected by source
sections rather than by cutting off the beginning of each file. Identifiers in
added/removed diff lines nominate matching declarations and uses; changed-head
excerpts provide the fallback when no diff is available. Matching ignores case
so a `mapper` call can select a `Mapper` type. Declaration names receive higher
priority than incidental identifier matches. Attached documentation is kept with
the declaration when it fits. Relevant callers and tests use the same selection.

The renderer shares space across selected files, prefers complete sections, then
uses bounded windows for oversized sections. Without a usable match it falls
back to complete prefix lines. Gaps and truncated tails are explicitly marked.
Every emitted source span retains its original line numbers, and evidence
validation receives the same diff and character allowance as the prompt renderer.
Omitted lines and partial physical lines cannot become valid source citations.
The final provider byte limit still preserves the complete diff and owner rules.

This is a bounded relevance heuristic, not type checking or complete symbol/call
resolution. Parsing is limited to 256,000 source characters, 4,096 sections and
32 traversal levels; unsupported sources and parser failures use the prefix
fallback. Existing discovery, ignore, commit identity and download limits still
apply. No extra downloads, model calls or customer-code execution are introduced.
TypeScript is now a backend runtime dependency because section selection uses
its installed parser.

The offline regression checks reuse both frozen p-map #88 inputs from
`benchmarks/corpora/quality-followup-async-20261019.json`. At a 16,000-byte request
allowance, the `Mapper` declaration and source-array-index documentation at lines
64-69 survive on both variants. This verifies supplied context and budgeting;
whether the model now reviews those changes correctly requires a separate live
evaluation. Historical predictions and published accuracy figures are unchanged.

## Cache and commit identity

`cached_imports` stores encrypted raw import specifiers and extraction metadata
under `(repositoryId, blobSha, parserVersion)`. Empty import lists are cached.
The existing encrypted source cache is reused too. Cached raw imports are
resolved using the reviewed commit's current paths, tree, and supported aliases.
Resolved edges are never reused blindly across renames, alias changes, or commits.

Repository ignore globs, excluded directories, symlinks, and oversized source
files are filtered before indexing downloads. Supported source extensions are
`.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs`, `.cjs`, `.py`, `.pyi`,
`.go`, `.java` and `.kt`. Eligible `go.mod` files are indexed for module identity
under the same download, byte, encryption and time limits. Ignoring a manifest
does not erase its inventory-only module boundary.

Parser version 4 caches a bundle of separate language interpretations per blob.
The file suffix chooses the interpretation after retrieval; identical content
stored as `.py` and `.ts` cannot share incompatible import edges. Resolution and
package visibility still use the current tree, never cached resolved paths.

Derived imports follow `CONTEXT_RETENTION_HOURS`, including indefinite retention
when it is zero. Finite expiry is enforced on reads and by the context sweep.
Switching from indefinite to finite retention gives previously unexpired records
a deadline. Dashboard disconnect, installation repository removal, and app
uninstall clear both caches. Writes lock/check the active repository so late
operations cannot recreate cached data after deactivation. Repository deletion
cascades to import-cache records.

## Deployment controls

These limits belong to the deployment, not an untrusted PR's `.aipr.yml`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `CONTEXT_INDEX_MAX_FILES` | `1000` | Eligible file paths inspected per review |
| `CONTEXT_INDEX_MAX_DOWNLOADS` | `100` | New blob downloads during import indexing |
| `CONTEXT_INDEX_MAX_BYTES` | `10485760` | Decoded-byte reservation budget for indexing downloads |
| `CONTEXT_INDEX_TIMEOUT_MS` | `20000` | Import indexing deadline, including cache work |
| `CONTEXT_INDEX_CONCURRENCY` | `4` | Parallel indexing reads, capped at 8 |

Invalid/nonpositive deployment values use their defaults. Prompt limits remain
`context.max_files`, `context.max_hops`, and `context.max_tokens`, clamped by the
existing platform ceilings. Selected contents may require additional reads after
indexing, bounded by the prompt file count and file-size ceiling. Inventory,
configuration and selected-content IO have separate ten-second deadlines; the
review worker's overall deadline and cancellation also apply.

A cold review can spend more GitHub calls than the previous dependency-only
walk. Warm indexing reuses encrypted import records without downloading those
blobs again. A warm review may still fetch selected source content if its separate
source-cache entry is missing or expired. Successful partial indexing is reusable
on later reviews, allowing download slots to advance to missing blobs. Repositories
above the inventory cap are not guaranteed eventual complete indexing.

## Evidence reporting

New review results persist `contextDiscovery`, returned by the job API as
`metadata.contextDiscovery`. It contains version, reviewed SHA, eligible/indexed/
missing/selected file counts, cache-hit counts, indexing downloads/decoded bytes,
elapsed time, status, and static reason codes. Raw index payloads and source
contents are not copied into this metadata or logs.

History shows discovery status even when no background files were selected:

- `COMPLETE`: all eligible files in the supported indexing scope were processed
  with a complete tree. This is not full semantic or application coverage.
- `PARTIAL`: useful indexing was attempted, but limits, missing files, unsupported
  resolution, unavailable storage, or an incomplete tree reduce the evidence.
- `UNAVAILABLE`: repository inventory or the relevant changed files could not
  support discovery.

Partial discovery is passed to the AI as a caveat and reflected in context risk
coverage. An empty list is not interpreted as proof that a file has no callers.
Old reviews without discovery metadata remain readable. New review publication
uses `review_pipeline_2` in analytics configuration to distinguish the changed
generation behavior; the risk scoring formula remains unchanged.

## Current resolution limits

Supported forms include static/type imports, re-exports, literal dynamic imports,
CommonJS `require`, relative modules, directory indexes, `.js` to `.ts` resolution,
and simple root aliases from `tsconfig.json` or `packages/tsconfig.json` for JS/TS.

| Language | Automatic relationships | Conservative boundaries |
| --- | --- | --- |
| Python | Static `import`, `from ... import`, aliases, comma lists, multiline imports, package initialization, relative imports in concrete packages, conventional root/`src/` layouts | Ambiguous roots are rejected. Dynamic loading, `sys.path`/`__path__` changes, star imports and unsupported relative package layouts reduce coverage. No dependency installation or custom import hooks. |
| Go | Literal import blocks/aliases, local package files resolved through the nearest pinned `go.mod`, package neighbours | Nested modules remain separate. External modules are not fetched or linked. Missing module identity, replacement/workspace configuration, build tags, platform filename variants, dot imports and cgo reduce coverage; active build targets are not inferred. |
| Java/Kotlin | Explicit qualified imports, Java static members via their declaring type, Kotlin aliases and top-level declarations, same-package neighbours | Only conventional `src/`, `src/java`, `src/kotlin`, `src/main/{java,kotlin}` and test roots within the same project. Production lookup does not pull in test-only declarations. Ambiguous symbols, wildcard imports, Kotlin receiver/generic functions, scripts, reflection and custom classpaths are unsupported. |

Package neighbours are labeled **same language package (usage not verified)**;
they do not create inferred caller edges. Import edges describe file/package
dependencies, not exact symbol calls. Framework dependency injection, overload
resolution, inheritance dispatch and runtime module loaders are not modeled.
Related non-JS/TS files retain whole-line context fallback when source sections
cannot be selected by the TypeScript section parser.
Each new language adapter retains at most 128 static import specifiers and 256
top-level declaration names per file. Exceeding these caps marks discovery partial.
Go package and JVM symbol lookups reuse an inventory scoped to the current tree;
they do not rescan all repository paths for every individual import.

Nested project configs, JSON-with-comments configs, `extends`/project references,
computed imports, and unresolved supported local references are disclosed as
partial resolution. Complete workspace/package-export resolution, other automatic
context language adapters, runtime call graphs, and base/head impact analysis for deleted modules
remain outside this release. Missing/deleted changed source files explicitly
reduce discovery coverage.

The language expansion needs no additional database migration. Rebuild and deploy
the backend/worker to use it. Rule packs have their own opt-in rollout; adding a
checklist does not add an import parser. Local CLI grouping uses available changed
source; it does not obtain the hosted unchanged-file index or fetch module files.
Delegated agents can investigate with their own reads or the keyless `context`
commands. These changes remain in the source candidate until separately released
on npm; Git commits do not update an installed CLI.

Import syntax references: [Python](https://docs.python.org/3/reference/import.html),
[Go](https://go.dev/ref/spec#Import_declarations),
[Java](https://docs.oracle.com/javase/specs/jls/se25/html/jls-7.html),
[Kotlin](https://kotlinlang.org/docs/packages.html).

## Related files by called name (PHP, Ruby, Rust, C/C++, C#)

These languages have no import adapter. For a changed file in one of them, the
builder takes up to 12 called names from the diff hunks (`Plugin::getAll()`,
`$obj->method()`, `Role.find_by`, `Session::new`, `checked_read()`): added and
removed lines first, then the hunk's unchanged lines, qualified names before
bare ones. Keywords, control flow and common builtins or standard types (`isset`,
`count`, `memcpy`, `unwrap`, `Console`, `std::`) are skipped. The shared
definition lookup (`services/ai/definition-lookup.ts`) then searches the head tree
in the changed files' languages, owner-named files first, then the changed files'
directories, with at most 40 file reads under a 10-second deadline.

Each defining file is added whole, with the reason "defines `Plugin::getAll`,
called in the change (matched by name, not by import)". These files rank after
import-based files and use only the file slots those and changed-source excerpts
leave in `context.max_files`; files that do not fit (or exceed 400 KB together)
are listed as dropped. Changed files themselves, ignored paths and paths
`isContextCandidate` would exclude (size, `vendor/`, hidden directories) are
never read or added. A name match can pick a same-named definition, so discovery
for these changes always reports `UNSUPPORTED_RESOLUTION`; failed or timed-out
reads add `CONTENT_UNAVAILABLE` (or `DEADLINE`) and only reduce the file count.

## Deploy and validate

Apply migration `20261020000000_context_import_index` and regenerate Prisma before
starting the updated backend. The production container's existing startup command
applies migrations. For a manual deployment:

```powershell
npm.cmd exec --workspace=backend -- prisma migrate deploy --schema prisma/schema.prisma
npm.cmd run prisma:generate
npm.cmd run build --workspace=apps/backend
npm.cmd run build --workspace=apps/web
```

Run ordinary suites, using fewer frontend workers on memory-constrained machines:

```powershell
npm.cmd test --workspace=apps/backend
npm.cmd test --workspace=apps/web -- --maxWorkers=2
```

The PostgreSQL suite is opt-in. Select an explicitly disposable localhost database
whose name ends in `_test`, apply migrations, and set `DATABASE_URL` and
`CONTEXT_TEST_DATABASE_URL` to that same URL before running:

```powershell
npm.cmd test --workspace=apps/backend -- src/services/context-index.integration.test.ts --maxWorkers=1
```

Validation includes the original cold-cache caller failure, callers' tests,
same-package name matches, ignored paths, tight prompt budgets, renames/deletions,
alias changes, cache reuse, indexing limits, partial results, cancellation,
provider input, metadata persistence, encrypted storage, concurrent upserts,
expiry/version isolation, disconnect cleanup and database cascades. A live
GitHub/AI review against a deployed installation is a separate smoke test.

## Changed-file source excerpts

Reviews also reuse exact-head source already loaded by import discovery. Small
changed files can be supplied whole; larger files receive bounded windows around
diff hunks plus a short module prefix. These excerpts are labeled separately
from unchanged callers, dependencies and tests. They carry actual source line
numbers, not inline anchors, and do not authorize findings on unrelated code.

At most four changed files use part of the configured context file limit. Source
content is capped at 16,000 characters, at most 12,000 per file; rendering uses
at most one third of the remaining shared prompt budget. Omitted or unavailable
source is disclosed. Whole lines are retained rather than fabricating truncated
source citations. This is bounded surrounding source, not a guarantee that the
entire enclosing function or all validation paths are present. No extra source
downloads are made for these excerpts, and ignored paths remain excluded. The
exception is changed files in the called-name languages above, which import
discovery does not read: up to the same four are read for their excerpts.
