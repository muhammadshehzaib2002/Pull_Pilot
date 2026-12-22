# Pull Pilot CLI

Review local Git changes with your coding agent: install the CLI and agent skills,
then say **Review my changes with Pull Pilot**. The release
package includes the review engine and scanner workers; users need Node.js
20.19+ or 22.12+ and Git, with no backend checkout, database or build step.

## Install from npm

```sh
npm install -g pullpilot
pullpilot agents install all
```

## What's new in 1.3.0

- `pullpilot review` now reads related files while reviewing, by default. `--no-investigate` gives the
  single-pass review (use it with models that have no tool support).
- Linters and security scanners that are installed on your machine (for example Gitleaks, Bandit,
  ShellCheck, Ruff) run on the changed files. Missing tools are listed as not installed. `--no-linters`
  turns them off.
- Review engine updates: the second check can label a finding as security (including denial of service
  from outside input), a disputed security finding is kept as "worth a look" instead of dropped, and
  removed security checks are reviewed.

Run the agent setup from your Git project's root, then open the project in your
coding agent and start a new session. You can replace `all` with `claude`, `codex`,
`copilot`, `gemini`, `windsurf`, `cursor` or `cline`.

Agent skills require CLI **1.2.0+** (check `pullpilot --version`). If you have an
older version, upgrade with `npm install -g pullpilot` or install the archive below. The
[local setup guide](https://reviewer.shehzaib.com/local-review) lists the current
npm release, archive options and a manual prompt fallback.

In Windows PowerShell, use `npm.cmd` and `pullpilot.cmd` when script execution
is disabled. Installation needs no provider API key. Delegated reviews use your
coding agent's model.

## New commands and flags at a glance

| Command or flag | What it does |
| --- | --- |
| `review --staged` | Review only the Git index (works with `check`, `delegate review` and `context` too). |
| `review --fail-on <level>` | Exit `3` when a finding is at or above the level. |
| `review --fail-open`, `--fast`, `--yes`, `--timeout-seconds <n>` | Never block on tool trouble; skip investigation and linters; record consent to send code; set a limit in seconds. |
| `hook install\|uninstall\|status` | Pre-commit hook that runs a fast, fail-open staged review. |
| `check [--staged\|--all\|target] [--fail-on <level>] [--checks-file <path>]` | Run `.pullpilot/checks.yml` rule checks with no model. |
| `checks import <CLAUDE.md>` | Print draft rule checks from bullet rules. |
| `review --no-checks` | Skip the rule checks that `review` and `delegate review` add by default. |
| `review --skeptic [--min-confidence <0-1>] [--hide-second-look] [--fail-on-second-look] [--max-skeptic-calls <n>]` | Second hostile pass that scores findings; low-confidence ones go in a separate "Worth a second look" list instead of being hidden. `--show-hidden` is accepted and does nothing. |
| `findings dismiss\|list\|restore\|accept\|unaccept\|history` | Permanent per-repo dismissals and accepted decisions, plus lessons from fix commits. |
| `scan --resume\|--changed-only`, `ledger status\|mark` | Only re-read files changed since the last run; honest coverage report. |
| `review --prove [--only-proven\|--prove-policy <p>] [--prove-timeout <s>] [--prove-max <n>] [--prove-sandbox auto\|container\|process\|none] [--prove-pull]` | Run model-written tests in a Docker container (or, without Docker, a no-network temp copy that can still read your files) to prove findings. |
| `prove doctor [--json]` | Is Docker usable, which sandbox images exist, and the exact `docker pull` commands. Exit `1` if not ready. |
| `context callers\|tests\|siblings <symbol>`, `context graph` | Function-level call graph facts (TypeScript and JavaScript, no model). |

`--prove-sandbox auto` (default) uses a Docker container when Docker and the image are available and otherwise falls back to process-level isolation with a warning; `container` refuses instead. Pull Pilot never pulls images on its own (`--prove-pull` opts in). A container limits what the test can see, but is not a security boundary against a determined attacker. Details: `docs/prove-findings.md`.

### Exit codes

- `0` success, nothing blocking.
- `1` the tool failed (provider error, timeout, unreadable repository). **`pullpilot check` also exits `1` when a rule check finds a violation at or above `--fail-on` (default `high`).**
- `2` bad usage (unknown flag, flags that cannot be combined).
- `3` `review --fail-on <level>` or `delegate finish --fail-on <level>` found a finding at or above the level (model, linter, security or rule check). The pre-commit hook blocks only on `3`.
- `4` `delegate finish` refused: a planned group is unread, unmarked or stale, or a submitted finding has no skeptic verdict. `--allow-incomplete` prints the partial report with a loud banner and still exits `4`, never `0`.

### How the features combine in `review`

Order: secret files are dropped and secret-like values are masked, then the model review runs, then dismissed findings are removed, then `--skeptic`, then `--prove`, then rule checks are added. Every call that sends code to the provider (review, skeptic, proof) goes through the same redaction. `--staged` works with all of them; `--prove` runs the proof against the staged content. Rule checks never see files that were skipped as secrets. `--prove` tests only the main list: findings under "Worth a second look" are listed as-is, with no proof line, and `--prove-sandbox` (auto, container, process, none) only changes where the proof tests run.

## Install a release archive instead

Download the `.tgz` archive and `SHA256SUMS` from the
[local setup guide](https://reviewer.shehzaib.com/local-review#install-archive),
then install the exact downloaded filename. Older archives are also available in
[GitLab CLI releases](https://gitlab.com/muhammadshehzaib/pull_pilot/-/releases).
For CLI 1.3.0:

```sh
npm install -g ./pullpilot-1.3.0.tgz
pullpilot --version
```

This repository can produce that archive with `npm ci` and `npm run cli:pack`.
It is written to `dist/releases/` together with its SHA-256 checksum file.
The release archive does not require publication to npm or a plugin directory.
Use the [local setup guide](https://reviewer.shehzaib.com/local-review) for the
agent setup, short review request and manual prompt fallback.

## Review with your coding agent

The delegated mode supplies Pull Pilot's file selection and review rules while
Claude Code or Codex performs the review with its own model. It needs no
separate Pull Pilot provider key.

Install the skills into your project once, start a new agent session, then ask
"Review my changes with Pull Pilot" — no long prompt to paste:

```sh
pullpilot agents install all     # or one of: claude, codex, copilot, gemini, windsurf, cursor, cline
pullpilot delegate review        # what the skill runs; also readable by hand
```

`agents install` writes only Pull Pilot's own skill and rule files, refuses to
overwrite changed ones without `--force`, and supports `--dry-run`. The older
`delegate preview`, `delegate rules` and `delegate diff` commands still work.

See the repository's [plugin installation guide](https://gitlab.com/muhammadshehzaib/pull_pilot/-/blob/master/plugins/pull-pilot/README.md)
for the Claude Code and Codex plugins.

## Review with a configured provider

CLI 1.2.0 and newer include these investigation and context commands:

```sh
pullpilot config set provider CLAUDE
pullpilot config set api_key -
pullpilot review
pullpilot review --from main --to HEAD --format json
pullpilot review --no-investigate --format json
```

Paste the provider key at the prompt. Other providers are OPENAI, GEMINI,
GROK, GROQ, DEEPSEEK and OLLAMA. Ollama uses `model` and `ollama_url` settings
instead of a provider key. `pullpilot llm test` sends a small live test review
to the configured provider.

Saved keys are bound to the selected provider. Changing the saved provider clears
its key; select the new provider, then save its own key. Keys saved by older CLI
versions have no provider binding and must be re-saved before use. A
`PULLPILOT_PROVIDER` override never reuses a key saved for another provider.
`PULLPILOT_API_KEY` remains an explicit credential for the selected cloud provider;
provider-native variables such as `OPENAI_API_KEY` are scoped to that provider.

`pullpilot review` lets the selected model find files, search literal source and
read numbered lines while reviewing; this is on by default. `--no-investigate`
gives the single-pass review, as does `context.enabled: false` in `.aipr.yml`
(an explicit `--investigate` with context disabled fails instead). Every provider
supports the protocol; the chosen model/server must support tools. Unsupported
tools fail clearly, without silently retrying as an ordinary review; use
`--no-investigate` with a model that has no tool support. Additional requests can
add cost and latency. Source/exclusion limits and incomplete investigation appear
in text output and JSON coverage.

`pullpilot review` also runs whichever supported linters and SAST tools are
installed on your machine (Ruff, Bandit, ShellCheck, Gitleaks, Hadolint and about
35 more) on the changed files, with fixed arguments and bundled configs; your
repository's own tool configs are not used. Tools that are not installed are
listed as "not installed", never as clean. `--no-linters` skips them. See
[Linters and SAST tools](../../docs/linters.md).

### Commit-time review, exit codes and secret protection

```sh
pullpilot review --staged --fail-on high     # only what is in the Git index
pullpilot hook install                       # pre-commit hook: staged review, fast and fail-open
pullpilot hook install --yes                 # also records permission to send code to your provider
pullpilot hook status | uninstall
```

- `--staged` reviews `git diff --cached` only (no unstaged or untracked files). It works with `review`, `delegate review|preview|diff|rules` and `context`, and cannot be combined with `--commit` or `--from/--to`. Review with `--staged` skips repository investigation, which reads the working tree.
- `--fail-on low|medium|high|critical` makes `review` exit `3` when a finding (model, linter or security check) is at or above that severity. Exit codes: `0` ok, `1` the tool failed, `2` bad usage, `3` blocking findings. Without the flag, findings never change the exit code. With `--skeptic`, only the main list counts (so the pre-commit hook is not blocked by doubtful findings); add `--fail-on-second-look` to count the "Worth a second look" list too.
- `--fail-open` turns a timeout, provider error, missing key, missing consent or incomplete review into a one-line message and exit `0`. `--fast` skips investigation and linters and defaults to a 60 second timeout; `--timeout-seconds <n>` sets any limit.
- `hook install` writes `pre-commit` where Git looks for hooks (plain `.git/hooks`, `core.hooksPath`, linked worktrees). It never overwrites a hook it did not write unless you pass `--force`, which keeps `pre-commit.pullpilot-backup`; `hook uninstall` restores that backup. For Husky or Lefthook it prints the line to add and edits nothing. It is a no-op when `CI` is set. The hook blocks a commit only on exit `3`; `git commit --no-verify` or `PULLPILOT_SKIP=1` skips it.
- Secret files (`.env*`, `*.pem`, `*.key`, `*.p12`, `id_rsa*`, `credentials*`, `.npmrc` and similar) are never sent, for every target, and a line such as `Safety: 2 sensitive files skipped (...)` is printed to stderr. Secret-like values (cloud keys, tokens, private-key blocks, `password = "..."`) are masked in the diff before it reaches the provider. Local security checks still see the unmasked diff.
- The first provider review prints a notice that your diff goes to the provider. At a terminal it asks once; `--yes` allows it without asking. Non-interactive runs keep working and see the notice once. Hooks and any `--fail-open` run never send code until permission is recorded (`--yes`, `hook install --yes`, or answering yes once).

For a tool-capable model already available on your Ollama server:

```sh
pullpilot config set provider OLLAMA
pullpilot config set model qwen3
pullpilot config set ollama_url http://localhost:11434/v1
pullpilot review
```

No cloud API key is needed for local Ollama, and `PULLPILOT_API_KEY` is not forwarded
to it. If your Ollama endpoint requires authentication, explicitly set
`OLLAMA_API_KEY` or save an `api_key` while OLLAMA is selected.

For OpenAI, `pullpilot config set
model <available-model-id>` selects a Responses-compatible model, including
Codex API models your API account can access. This uses your API credentials;
it does not use Codex subscription sign-in tokens. Delegated Codex reviews use
the coding agent's own access and need no separate provider key.

### Enforced completion for delegated reviews

In delegate mode your coding agent does the review, so Pull Pilot makes the end of the run checkable:

```sh
pullpilot delegate review --json                      # plan; records the groups handed out
pullpilot delegate review --group <id> --json         # read one group (repeat for each)
pullpilot ledger mark <id> --reviewed                 # or --skipped "<reason>" / --failed "<reason>"
pullpilot delegate submit --file findings.json        # or --file - for stdin; every finding needs a skeptic verdict
pullpilot delegate finish [--fail-on high] [--fail-on-second-look] [--hide-second-look] [--json]   # exit 0 complete, 3 --fail-on matched, 4 incomplete
```

`finish` refuses (exit 4, with a plain list) while any planned group is unread, unmarked or stale, or any
finding lacks a verdict. It proves coverage was marked and verdicts attached; it cannot prove the agent read
carefully. Low-confidence findings go in a "Worth a second look" section (JSON `secondLook`, alias `hiddenLowConfidence`), same as `review --skeptic`; `--fail-on` counts the main list only unless `--fail-on-second-look` is passed. Schema, rules and limits: [docs/delegate-enforcement.md](../../docs/delegate-enforcement.md).

### Skeptic pass and confidence scores

`pullpilot review --skeptic` sends each model finding to a second, hostile prompt that tries to
disprove it, scores it 0-1, and moves findings under `--min-confidence` (default 0.35) to a separate
**Worth a second look (N)** list (confidence, verdict and counter-evidence each; JSON key `secondLook`).
Nothing is hidden. `--hide-second-look` shows only a count; `--show-hidden` is now a no-op (JSON
`hiddenFindings` is a deprecated alias of `secondLook`, emitted only with that flag). A finding whose
cited line or quote does not exist in the file is counted as "N dropped as unsupported" (JSON
`droppedUnsupported`), with the reason. `delegate review` output ends with the same checklist
for your coding agent. See [docs/hostile-reviewer.md](../../docs/hostile-reviewer.md).

### Keyless investigation for Claude Code and Codex

Your coding agent can investigate through these bounded commands:

```sh
pullpilot context find payment
pullpilot context search processPayment --path src
pullpilot context read src/payment.ts --start-line 10 --end-line 80
pullpilot context callers processPayment      # also: tests, siblings (TypeScript/JavaScript)
pullpilot context graph                       # callers/tests/siblings of every changed symbol
```

The call-graph commands are described in [docs/call-graph.md](../../docs/call-graph.md).

Use the same `--commit` or `--from/--to` flags as the review. Context commands
return JSON and never call a model or require a provider key. Repository ignores,
sensitive-file exclusions and limits apply. For full-project scans, these commands
can supply additional background; the agent still reports reviewed/skipped/pending
coverage itself. In PowerShell use `pullpilot.cmd`.

Local reviews honor `.aipr.yml` and run diff-based security checks. They do not
include the hosted GitHub App's repository context discovery, dashboard rules,
whole-file Semgrep scans or GitHub comment delivery. Delegated review quality
also depends on the host agent following the supplied rules and reading context.

Exit codes: 0 means completion, including reviews with findings; 1 means a
review or setup failure (and `check` violations); 2 means invalid command usage;
3 means `--fail-on` matched; 4 means `delegate finish` refused (see Exit codes above).

## GitLab merge-request reports

The [GitLab CI template](https://gitlab.com/muhammadshehzaib/pull_pilot/-/blob/master/docs/gitlab-merge-request-review.md)
uses the published CLI to review same-project merge requests and save downloadable
Markdown/JSON reports. Configure a provider key or a reachable Ollama server in
CI. This first version produces artifacts rather than MR comments or hosted
dashboard integration. It is separate from the pipeline that tests Pull Pilot.

## Audit the full project with your coding agent

CLI 1.1.0 adds full-file scan preparation, including unchanged files:

```sh
pullpilot scan . --format json
pullpilot scan src --format json
pullpilot scan src --group <id> --format json
```

Run this from a Git repository. `--path src` is an alternative to a positional
path. `pullpilot delegate scan` is an alias. Use `pullpilot.cmd` and `npm.cmd`
in Windows PowerShell if script execution is disabled.

Ask Claude Code or Codex to read every returned group with the same path, follow
its full-file rules, investigate related code, and report findings plus a
reviewed/skipped/pending checklist. Group requests include scoped owner rules,
enabled language packs and original numbered source. No provider is constructed,
no model is called by the CLI, and no provider API key is needed. `scan` does not
run the direct-review security scanners or publish GitHub comments.

The manifest's `READY_FOR_AGENT` and `NOT_REVIEWED` states mean preparation only.
Exit 0 means preparation succeeded; it does not mean the project was reviewed or
found clean. The coding agent performs the audit. Default diff-review commands
retain their existing meaning and do not inspect unchanged files.

### Coverage ledger: resume, re-review only what changed, and honest coverage

Scans record what was read and marked in `.pullpilot/ledger.json` (a self-ignoring
folder; set `PULLPILOT_LEDGER` to use another file). After reading a group, the agent
records the result, then anyone can ask what was really covered:

```sh
pullpilot ledger mark <group id> --reviewed --findings 2
pullpilot ledger mark <group id> --skipped "generated parser"
pullpilot ledger status [--json]        # X of Y fully reviewed; never-reviewed, stale, skipped, excluded
pullpilot scan . --resume               # only files not yet reviewed at their current content
pullpilot scan . --changed-only         # same, plus files that import a changed file
```

`mark` only accepts groups that `scan --group` handed out. Files beyond the per-run limits
are listed as not selected, and `--resume` pages on to them. See
[docs/coverage-ledger.md](../../docs/coverage-ledger.md).

Selection uses current tracked files plus non-ignored untracked files, including
projects with no commits yet. Git-ignored untracked files are not enumerated.
Repository ignore rules apply. Generated/dependency directories, environment and
credential files, symlinks, binary/non-UTF-8 files, empty/deleted/unreadable files
and oversized files are explicitly skipped. Scan paths must remain inside the
repository; submodule directories are not recursively scanned.

Limits: 2,000 selected files, 256 KiB maximum raw file size, 16 MiB total raw
source, and groups of at most six files in one directory and 64 KiB of numbered
source. A whole file must fit a group; content is never silently truncated.
Every enumerated omission has a reason in `files`. The agent must disclose
remaining groups and exclusions when reporting coverage.

Group IDs bind file paths, exact byte hashes, configuration and CLI version.
Use a new manifest if source or rules change. This is a stateless workflow:
the CLI does not store source or a durable review-completion checkpoint.

## Language and path rules

The current source candidate contains 21 built-in packs, including PHP, Kotlin,
C/C++, C#, Ruby, Swift, SQL, GraphQL, Prisma, Protocol Buffers and shell guidance.
Rebuild/reinstall this candidate to use new pack data; existing npm installations
are unchanged until a new release is published. Local grouping recognizes supported
Python/Go/Java/Kotlin import syntax when the necessary changed source is present;
it does not build the hosted unchanged-file index or infer missing build metadata.
Delegated Claude Code/Codex agents can read related code themselves.

`pullpilot rules check src/Main.java --format json` inspects the rules for a
path without calling a model. `pullpilot delegate rules -- src/Main.java`
supplies the same scoped rules to your coding agent. Without explicit paths,
delegated rules use the selected changed files and accept the usual target flags.

Project rules a program can verify live in `.pullpilot/checks.yml` and run with no
model: `pullpilot check [--staged|--all] [--fail-on high]` exits non-zero on violations,
`review` and `delegate review` include them as `source: rule-check` findings, and
`pullpilot checks import CLAUDE.md` drafts a file from bullet rules. See
[docs/rule-checks.md](../../docs/rule-checks.md).

Built-in packs require both `REVIEW_RULE_PACKS_MODE=on` and the repository's
`review_rules: {version: 1, builtin_packs: true}` configuration. Mode `shadow`
records candidate selection without changing pack guidance sent to the model;
default mode is `off`. Scoped owner rules still apply in every mode. See
[supported packs, examples and rollout](https://gitlab.com/muhammadshehzaib/pull_pilot/-/blob/master/docs/language-specific-review-rules.md).

## Learned project conventions

Nobody has to write `.aipr.yml` rules for Pull Pilot to know a project's habits.
`review`, `scan` and `delegate rules` learn conventions from the working tree and
local history: rules stated in `CLAUDE.md`, `AGENTS.md`, `.cursorrules` and similar
files; patterns most of the code follows (for example "38 of 40 queries filter
deleted rows"); and the kinds of bug recent `fix:` commits repaired. Each comes
with its evidence and is advisory, never a binding owner rule.

`pullpilot rules discover` prints what was learned without calling a model; add
`--check` to have your configured provider drop notes about how people work, as
`review` does automatically.
Switch it off with `PULLPILOT_RULE_DISCOVERY=off` or `discovered_rules: false`.
Nothing is uploaded or written; files the scan would skip (ignored, generated or
sensitive such as `.env`) are never read.

## Maintainer checks

```sh
npm run cli:build
npm run cli:test
npm run cli:package:test
npm run cli:pack
```

The package smoke test installs a real archive outside the checkout, checks
delegation and scanner workers, loads every provider module, and runs a review
with a fake provider. It makes no model requests. Dependency installation may
contact the npm registry. `prepack` always rebuilds the shipped engine directly
from backend source; no install-time build or Prisma generation is required.

Publishing to npm requires access to the existing `@aipr` scope and a separate
publication step. This package is licensed AGPL-3.0-only; its LICENSE and the
engine's corresponding TypeScript modules are included in the archive.
