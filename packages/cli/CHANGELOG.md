# Changelog

## 1.4.0

**Smaller install.** Reviewing with your coding agent no longer downloads the AI provider libraries
or TypeScript.

**Action needed if you use `pullpilot review` with your own API key:** install the libraries once, for
example `npm install -g @anthropic-ai/sdk typescript` for Claude. The command tells you which ones.

Reviewing with your coding agent:

- Diff pages show line numbers and fit on one screen; large files arrive in parts instead of being skipped.
- Changes over 100 files no longer crash `delegate rules`.
- New `delegate review --brief`: a short plan, about ten times smaller for large changes.
- New `delegate rules --linters`: adds results from linters installed on your machine.
- `context read` returns a page for a long range instead of failing.

## 1.3.0

- `pullpilot review` reads related files while reviewing (`--no-investigate` turns it off).
- Installed linters and security scanners run on changed files (`--no-linters` turns them off).
- Disputed security findings are kept as "worth a look", and removed security checks are reviewed.
