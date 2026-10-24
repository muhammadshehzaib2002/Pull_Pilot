# Broader language coverage: implementation plan

Goal: supply useful language-specific review guidance and discover related code
outside JavaScript/TypeScript. Rule selection, import discovery and AI accuracy
are separate capabilities; adding a rule pack does not establish parser support.

## Delivery chunks

Each chunk has its own validation, commit and push to GitHub `origin/master`.
If GitHub rejects a push, retain the commits locally, report the error, and
continue preparing the remaining chunks without rewriting remote history.

1. **Plan** — record scope, acceptance checks, limitations and delivery order.
2. **Review checklists** — original packs for PHP, Kotlin, C/C++, C#, Ruby,
   Swift, SQL, GraphQL, Prisma, Protocol Buffers and shell scripts. Keep
   existing precedence, owner overrides, opt-in rollout and byte limits.
   Validate selection, examples, unknown extensions and mixed-file budgets.
3. **Python context** — language-aware extraction and conservative repository
   resolution for static imports, relative imports, package initializers and
   conventional `src/` layouts. Integrate into forward/reverse context walks,
   exact-commit indexing and grouped review. Reject ambiguous matches and
   disclose unsupported resolution. Preserve JS/TS behavior.
4. **Go context** — static imports and package siblings using pinned `go.mod`
   module identity. No external dependency downloads, execution, or guessed
   third-party edges. Test callers, package tests and multi-module boundaries.
5. **Java/Kotlin context** — static qualified imports, Kotlin aliases and
   same-package neighbours within conventional source roots. No wildcard,
   reflection or build-system classpath guessing. Test ambiguity and package
   boundaries. Preserve cancellation, ignore rules and source/byte budgets.
6. **Release documentation and integration** — document supported syntax and
   limitations, run combined context/rule/CLI regressions and builds, verify
   packaged modules. Keep npm publication and production activation separate
   from Git pushes.

## Shared requirements

- Read only repository files from the selected commit/tree. Never execute
  imports, fetch packages, or access arbitrary URLs.
- Respect ignored/sensitive paths, regular-file checks, existing file/download/
  time/prompt limits and context opt-out.
- Cache extracted syntax by parser version and language; resolve paths against
  the current tree. Identical bytes in differently typed files must not share
  incompatible parse results. No database migration unless proven necessary.
- Report partial/unsupported discovery instead of claiming complete context.
- Prefer missing an uncertain edge over inventing a caller or dependency.
- Meaningful tests cover actual selection and retrieval, not only regex output.
- No live model calls or credentials are needed for this work.

## Explicit boundaries

This iteration expands checklists broadly and adds automatic context for Python,
Go, Java and Kotlin. It is not a compiler, full symbol index or language server.
Rust modules, PHP autoloading, C/C++ include/build paths, C# project references,
Ruby loading, Swift modules and framework-specific dependency injection remain
future context adapters. Tool-driven investigation can still search/read eligible
files independently of automatic import discovery.

## Progress

- Plan: recorded.
- Chunk 2: implemented 11 additional packs; 60 resolver tests and backend build passed.
- Chunk 3: Python imports, conservative resolution, forward/reverse context,
  grouping and language-safe blob cache implemented; 149 focused tests passed.
- Chunk 4: Go module/package imports and labelled package neighbours implemented;
  109 focused tests and backend build passed. Platform-dependent/cgo/replacement
  resolution is disclosed as unsupported rather than inferred.
- Chunk 5: Java/Kotlin qualified/static imports, aliases, declarations and
  package neighbours implemented; 71 focused tests and backend build passed.
  Ambiguous symbols and unsupported classpaths are not guessed.
- Chunk 6: implementation documentation, conservative module boundaries, bounded
  extraction and per-tree package/symbol lookups completed. Full backend suite:
  2,732 passed, 84 skipped (136 suites passed, 9 skipped); CLI suite: 56 passed;
  backend and standalone CLI builds passed; fresh-package installation and
  scanner/investigation/language smoke test passed outside the checkout.
- GitHub delivery: each completed chunk is a separate local commit. Pushes to
  `origin/master` are rejected with HTTP 403: GitHub reports the account suspended.
  No force push, remote rewrite or alternative-account workaround was attempted.
- Publication/deployment: not performed. Existing npm installations and VPS
  processes retain their current behavior until separately released/deployed.

## Validation commands

```powershell
npm.cmd run test --workspace=backend -- --maxWorkers=3
npm.cmd run build --workspace=backend
npm.cmd run cli:build
npm.cmd run cli:test
npm.cmd run cli:package:test
git diff --check
```

Run CLI tests and package smoke tests sequentially: packing rebuilds the shared
engine output. Opt-in database/live integration tests remain skipped without
their explicitly configured test services. All provider tests use mocked calls;
no paid AI requests or customer credentials are required.

The six commits can be delivered in order by a normal `git push origin master`
once the existing account's GitHub access is restored. Git preserves their
separate chunk history even when they are delivered by one later push.
