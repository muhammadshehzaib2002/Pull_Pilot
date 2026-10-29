# Rule discovery

Most teams never write `.aipr.yml` guidelines, so a review used to judge every
repository like a generic project. Rule discovery learns a repository's own
conventions from three sources and gives them to the reviewer as advisory context.

## Sources

| Source | What it reads | Example evidence |
| --- | --- | --- |
| Project docs | `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.cursorrules`, `.cursor/rules/`, `.windsurfrules`, `.windsurf/rules/`, `.devin/rules/`, `.clinerules` (file or folder), `.cline/rules/`, `.github/copilot-instructions.md`, `.github/instructions/`, `CONTRIBUTING.md`; never assistant `skills/` folders | `CLAUDE.md:178` |
| Code patterns | Prisma schema plus source: soft-delete filters, owner-scoped queries, duplicate-key handling on unique models, route auth middleware, widely used timezone/response/transaction helpers | `73 of 205 reads filter on deletedAt` |
| Past fixes | Recent non-merge `fix:` commits: recurring kinds of bug and files that keep needing fixes | `15 past fixes, e.g. "fix(payments): stop … billing twice"` |

Docs lines are kept only when they state a rule about the code. Lines about
process (commits, test runs, tooling, how to answer) are dropped, and a line that
names identifiers the code really uses ranks highest. A nested file applies only
to its folder; a rule about tests applies only to test files. A code pattern is
claimed only when most of the code follows it, or when many deliberate uses
exist (admin, job and script code is left out of owner scoping). A theme from
fix history needs at least two fixes; a hotspot needs three on one source file.

## AI check of doc rules

The keyword filter cannot always tell a code rule from a note about how people
work: a line about test databases names identifiers the code really uses. So when
a provider is available, one small JSON call sorts the doc-derived lines (at most
60) into CODE or PROCESS and drops PROCESS. Code patterns and fix history are never
sent, since they come from the code itself.

- Hosted reviews run it once per review with the owner's provider; the answer is
  saved as the `RULE_CLASSIFICATION` checkpoint, so a retry never pays again.
- `pullpilot review` runs it with the configured provider. `pullpilot rules
  discover --check` shows the checked list; without `--check` it makes no model call.
- Delegated runs (`scan`, `delegate rules`) have no provider key; the coding agent
  is told to ignore process notes instead.
- The model is told to answer CODE when unsure. A missing or malformed verdict
  keeps the line, and a failed call keeps every rule, so the check can only remove.

## Safety

- Learned rules are labelled as data in their own prompt block, after binding
  owner rules. They cannot suppress findings, lower severity or change the report
  format. The finding verifier sees them as non-binding context.
- Text that tries to steer the reviewer ("ignore previous instructions", "do not
  report") is never learned.
- Hosted pull-request reviews read the **base** commit, so a PR cannot rewrite the
  docs or history it is judged by. Pushes use the head commit, as for `.aipr.yml`.
- Learned rules are frozen with the review plan, so a retried group sees the same
  conventions. File contents go through the existing encrypted blob cache.
- The CLI never uploads or writes anything, and skips ignored, generated and
  sensitive files exactly as `scan` does.

## Turning it on and off

| Surface | Default | Switch |
| --- | --- | --- |
| CLI (`review`, `scan`, `delegate rules`, `rules check`) | on | `PULLPILOT_RULE_DISCOVERY=off` |
| Hosted GitHub reviews | off | `RULE_DISCOVERY_MODE=on` |
| Any repository | — | `discovered_rules: false` in `.aipr.yml` |

`pullpilot rules discover [--format json]` prints what was learned, with evidence,
without calling a model.

## Limits

- Hosted discovery samples up to 8 instruction files, 150 source files (128 KiB
  each, data-access folders first) and 200 commits, looking up changed files for
  at most 20 fix commits. The CLI reads up to 12, 1,500 and 400. A limit that cuts
  reading short marks the result partial.
- Code patterns currently understand Prisma schemas and Express-style routes;
  helper detection works for JS/TS, Python and Go definitions. Other stacks get
  docs and history only.
- The heuristics have been checked on one real repository, not measured for
  review accuracy. Learned rules can be wrong; the reviewer is told to apply one
  only when a line demonstrably breaks it.
