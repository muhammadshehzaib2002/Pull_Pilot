# Pull Pilot CLI

**AI code review with the coding agent you already use.** Pull Pilot picks the changed files,
keeps secret files out, applies your project's rules and tracks what was actually reviewed.
Claude Code, Codex, Cursor or Copilot does the review with its own model, so no extra API key is needed.

```sh
npm install -g pullpilot
```

Then, in your project:

```sh
pullpilot agents install all    # or one of: claude, codex, copilot, gemini, windsurf, cursor, cline
```

Start a new agent session and say **Review my changes with Pull Pilot**.
Needs Node.js 20.19+ or 22.12+ and Git. In Windows PowerShell use `npm.cmd` and `pullpilot.cmd`.

## What you see

`pullpilot delegate review` shows what will be reviewed before any model reads it:

```text
2 files to review in 1 group (~104 tokens), 1 skipped.

Group 1 · 2 files · ~104 tokens
  Why: All in src/.
  - src/cart.js
  - src/pay.js

Skipped 1 file:
  - .env — may hold passwords or keys, so it is never sent

No files have been reviewed yet.
```

## Review with your coding agent

The installed skill runs these for you:

```sh
pullpilot delegate review --brief        # the plan: one line per group of files
pullpilot delegate rules [--linters]     # what to look for; --linters adds results from installed linters
pullpilot delegate review --group <id>   # one page of the diff, with line numbers
```

Use `--commit <ref>` or `--from <base> --to <branch>` to choose what is reviewed.
`agents install` writes only Pull Pilot's own files and will not overwrite changed ones without `--force`.
Claude Code and Codex plugins: [plugin guide](https://github.com/muhammadshehzaib2002/Pull_Pilot/blob/master/plugins/pull-pilot/README.md).
Other ways to install: [local setup guide](https://reviewer.shehzaib.com/local-review).

## Review with a configured provider

This mode calls a model with your own API key. It needs a few libraries that the default install leaves out:

```sh
npm install -g openai typescript                        # OPENAI, GROK, GROQ, DEEPSEEK, OLLAMA
npm install -g @anthropic-ai/sdk typescript             # CLAUDE
npm install -g @google/generative-ai typescript         # GEMINI
```

Then:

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
[Linters and SAST tools](https://github.com/muhammadshehzaib2002/Pull_Pilot/blob/master/docs/linters.md).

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

### Keyless investigation for Claude Code and Codex

Your coding agent can investigate through these bounded commands:

```sh
pullpilot context find payment
pullpilot context search processPayment --path src
pullpilot context read src/payment.ts --start-line 10 --end-line 80
```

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
review or setup failure; 2 means invalid command usage.

## Audit the full project with your coding agent

`scan` covers whole files, including unchanged ones:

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

`pullpilot rules check src/Main.java --format json` shows the rules for a path without calling a model.
[Supported packs, examples and rollout](https://github.com/muhammadshehzaib2002/Pull_Pilot/blob/master/docs/language-specific-review-rules.md).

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

## More

- [Changelog](https://github.com/muhammadshehzaib2002/Pull_Pilot/blob/master/packages/cli/CHANGELOG.md)
- [GitLab merge-request reports](https://github.com/muhammadshehzaib2002/Pull_Pilot/blob/master/docs/gitlab-merge-request-review.md)
- [Building and releasing](https://github.com/muhammadshehzaib2002/Pull_Pilot/blob/master/docs/cli-release.md)

Licensed AGPL-3.0-only. The package includes the LICENSE and the engine's TypeScript source.
