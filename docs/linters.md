# Linters and SAST tools

Pull Pilot runs 42 well-known linters and static-analysis (SAST) tools on every
reviewed change, next to the AI review and the built-in security probes
(SAST patterns, secrets, dependency advisories). Only tools whose file types
appear in the change run, only results on changed lines are reported, and a
tool that is missing, crashes or times out is shown as skipped or failed,
never as a clean result.

Status: built and covered by unit tests. **The `linter-runner` image has not
been built or run yet** (Docker was unavailable when this was written), so the
pinned versions, download URLs and each tool's exact flags still need one real
build and a smoke test (see [Deploy](#deploy)).

Code: `apps/backend/src/services/linters/` (registry, parsers, executor,
runner), `apps/backend/src/linter-runner.ts`, bundled configs in
`apps/backend/linters/configs/`, pinned installs in `apps/backend/linters/` and
the `linter-runner` target of `apps/backend/Dockerfile`.

## Tools

13 security tools and 29 quality tools. "Security" tools produce
`SECURITY`-category findings; a few quality tools also mark individual rules
as security (ESLint `security/*` rules from eslint-plugin-security, RuboCop
`Security/*` cops, Hadolint DL3002/DL3004/DL3026/DL4001, actionlint
credential/permission checks, PMD security rules).

| id | Tool | Files | Kind | Version | Licence |
| --- | --- | --- | --- | --- | --- |
| `gitleaks` | Gitleaks | all text files (secrets) | security | 8.24.0 | MIT |
| `trufflehog` | TruffleHog (no verification) | all text files (secrets) | security | 3.88.0 | AGPL-3.0 |
| `detect-secrets` | detect-secrets | all text files (secrets) | security | 1.5.0 | Apache-2.0 |
| `bandit` | Bandit | Python | security | 1.8.3 | Apache-2.0 |
| `gosec` | gosec | Go | security | 2.22.2 | Apache-2.0 |
| `njsscan` | njsscan | JavaScript, TypeScript (Node.js) | security | 0.4.3 | LGPL-3.0 |
| `checkov` | Checkov | Terraform, CloudFormation, Kubernetes, Dockerfile, GitHub Actions, Helm, Bicep | security | 3.2.382 | Apache-2.0 |
| `trivy-config` | Trivy (misconfiguration scan only) | Terraform, CloudFormation, Kubernetes, Dockerfile, Helm | security | 0.76.0 | Apache-2.0 |
| `kics` | KICS | Terraform, CloudFormation, Kubernetes, Dockerfile, Docker Compose, Ansible, OpenAPI | security | 2.1.5 | Apache-2.0 |
| `zizmor` | zizmor (offline) | GitHub Actions | security | 1.5.1 | MIT |
| `flawfinder` | Flawfinder | C, C++ | security | 2.0.19 | GPL-2.0-or-later |
| `psalm` | Psalm (taint analysis) | PHP | security | 6.8.8 | MIT |
| `kube-linter` | KubeLinter | Kubernetes manifests | security | 0.7.2 | Apache-2.0 |
| `eslint` | ESLint + eslint-plugin-security + typescript-eslint | JavaScript, TypeScript | quality | 9.22.0 | MIT |
| `biome` | Biome | JavaScript, TypeScript, JSON, CSS | quality | 1.9.4 | MIT OR Apache-2.0 |
| `oxlint` | Oxlint | JavaScript, TypeScript | quality | 0.16.0 | MIT |
| `stylelint` | Stylelint | CSS, SCSS | quality | 16.16.0 | MIT |
| `htmlhint` | HTMLHint | HTML | quality | 1.1.4 | MIT |
| `ruff` | Ruff | Python | quality | 0.11.0 | MIT |
| `pylint` | Pylint | Python | quality | 3.3.6 | GPL-2.0-or-later |
| `mypy` | mypy (no-install mode) | Python | quality | 1.15.0 | MIT |
| `revive` | revive | Go | quality | 1.7.0 | MIT |
| `rubocop` | RuboCop | Ruby | quality | 1.74.0 | MIT |
| `phpstan` | PHPStan | PHP | quality | 2.1.8 | MIT |
| `phpcs` | PHP_CodeSniffer (PSR-12) | PHP | quality | 3.12.0 | BSD-3-Clause |
| `pmd` | PMD (quickstart rules) | Java | quality | 7.11.0 | BSD-style |
| `checkstyle` | Checkstyle (bug-prone checks) | Java | quality | 10.21.4 | LGPL-2.1-or-later |
| `ktlint` | ktlint | Kotlin | quality | 1.5.0 | MIT |
| `detekt` | detekt | Kotlin | quality | 1.23.8 | Apache-2.0 |
| `cppcheck` | Cppcheck | C, C++ | quality | 2.10 (Debian bookworm) | GPL-3.0-or-later |
| `shellcheck` | ShellCheck | Shell | quality | 0.10.0 | GPL-3.0-or-later |
| `hadolint` | Hadolint | Dockerfile | quality | 2.12.0 | GPL-3.0 |
| `actionlint` | actionlint | GitHub Actions workflows | quality | 1.7.7 | MIT |
| `yamllint` | yamllint | YAML | quality | 1.36.0 | GPL-3.0 |
| `markdownlint` | markdownlint-cli | Markdown | quality | 0.44.0 | MIT |
| `sqlfluff` | SQLFluff (raw templater) | SQL | quality | 3.3.1 | MIT |
| `squawk` | Squawk | PostgreSQL migrations (`migrations/`, `migrate/`, `db/`) | quality | 1.6.1 | Apache-2.0 OR MIT |
| `buf` | Buf lint | Protocol Buffers | quality | 1.50.0 | Apache-2.0 |
| `prisma-validate` | Prisma validate | Prisma schema | quality | 6.19.3 | Apache-2.0 |
| `tflint` | TFLint (built-in ruleset) | Terraform | quality | 0.55.1 | MPL-2.0 |
| `cfn-lint` | cfn-lint | CloudFormation | quality | 1.30.0 | MIT-0 |
| `typos` | typos | source code and docs (spelling) | quality | 1.30.2 | MIT OR Apache-2.0 |

GPL/LGPL/AGPL tools run as separate programs; Pull Pilot does not link them.
Pull Pilot itself is AGPL-3.0.

Kubernetes, CloudFormation and IaC tools also test file content (for example
`apiVersion:` plus `kind:`, or `AWSTemplateFormatVersion`), so ordinary YAML is
not sent to them.

### Tools considered and not added

| Tool | Why not |
| --- | --- |
| Semgrep | Already integrated as the opt-in `security.semgrep` pass. Its registry rule packs need a network download, and the Semgrep Rules License restricts use in a hosted code-review service. |
| OSV-Scanner, Trivy vulnerability scan, Grype, cargo-audit, pip-audit, npm audit, govulncheck | Need a live or freshly downloaded advisory database. The existing dependency probe already queries OSV.dev through Pull Pilot's own bounded client. |
| Brakeman | Brakeman Public Use License restricts use in commercial products and services. |
| tfsec | Deprecated; its checks moved into `trivy config`, which is included. |
| golangci-lint, Staticcheck, go vet | Need full type checking with all dependencies; only the changed files are available. golangci-lint configs can also load Go plugins. revive (AST only) and gosec are included instead. |
| Clippy | Requires `cargo build`, which runs `build.rs` scripts and procedural macros: repository code. |
| SpotBugs, find-sec-bugs | Need compiled bytecode (a project build). PMD and Checkstyle work on source and are included. |
| SwiftLint | Needs the Swift toolchain and SourceKit on Linux (about 1.5 GB). |
| tsc, Pyright | Type checking needs the project's dependencies installed. mypy runs in a no-install mode with missing imports ignored. |
| ansible-lint | Can install roles and collections and load custom Python rules. KICS covers Ansible security checks. |
| clang-tidy, .NET analyzers, Credo, Sobelow, PSScriptAnalyzer | Need a compilation database, project build, `mix` compile or PowerShell. |
| Terrascan | Archived upstream. |
| Bearer | Elastic License 2.0 (not open source). |
| kubeconform, lychee, Vale | Need schema/link/style downloads at run time. |
| docker compose config, dclint | Compose config needs the Docker CLI and interpolates environment variables; KICS and Checkov already check Compose files. |
| codespell | Overlaps typos. |

## How it runs

1. Before the AI review, the worker selects the tools whose file types appear in
   the PR's changed files (after `.aipr.yml` `ignore`), reads those files at the
   reviewed head commit through the GitHub API (at most 60 files, 200 KB each,
   4 MB in total), and sends each tool only its own files.
2. Tools run in the `linter-runner` service, two at a time, within a total
   budget (`LINTERS_TOTAL_TIMEOUT_MS`, default 4 minutes) and a per-tool limit
   (60 s, 120-150 s for JVM and IaC tools). When the budget is spent, remaining
   tools are recorded as skipped ("time budget used up").
3. Each report (SARIF where the tool supports it, otherwise JSON or a stable text
   format) is parsed defensively. Reported paths are mapped back to the files the
   tool was given; anything else is dropped. Results on unchanged lines are
   dropped (counted in coverage). Results with no line are kept as
   **whole-file** findings, marked "Whole file:", and appear in the summary
   instead of inline.
4. Caps: at most 10 results per rule, 25 per tool and 60 in total; the
   truncation is recorded. Several tools flagging the same line for the same
   kind of problem become one finding with every rule id.
5. The results and the operator setting are frozen into the review plan, so a
   retry never reruns the tools, and plans saved before this feature keep
   running without linters.

### In the review

- Findings carry source `LINTER` (dashboard badge "Linter"), a rule key such as
  `linter:bandit:B602`, and the tool name in the text, e.g.
  `[Bandit] B602: subprocess call with shell=True ... (CWE-78)`.
- They join the review like other deterministic findings: inline comments on
  changed lines (same anchoring policy as SAST/secrets findings), the summary
  for whole-file results, risk scoring by severity, and finding history.
- **Deduplication:** a linter result on the same file and line as an AI, rule or
  probe finding of the same family (security vs quality) is folded into that
  finding (its `sources` gain `LINTER`, its `ruleKeys` gain the tool rule)
  instead of becoming a second comment.
- **Severity:** security results use the tool's severity (secrets are `high`,
  verified TruffleHog secrets `critical`) and bypass `min_severity`, like the
  security probes. Quality results: errors `medium`, warnings `low`, style and
  conventions `info`; they honour `min_severity` (so style-only tools such as
  markdownlint and typos show up only with `min_severity: info`).
- Linter results add severity points to the risk score like other findings but
  do not trigger the deterministic-security BLOCK rule, which stays tied to the
  built-in SAST, secrets and dependency probes.
- Linter results are not passed to the AI reviewer or verifier as context; the
  security probe results are not either.
- **PR summary:** one line, e.g.
  `Linters & SAST tools: 6 of 8 applicable tools ran (2 security, 4 quality); 3 finding(s) on changed lines; 1 skipped, 1 failed: pylint (timed out), mypy (not installed). A skipped or failed tool is not a clean result.`
- **Dashboard:** the review page's coverage card lists every applicable tool as
  Ran (with findings and file counts), Skipped or Failed with the reason.
- **API:** `GET /jobs/:id` returns `metadata.linterCoverage`.

## Safety model

Tools only read data. Nothing builds, installs or runs project code.

- **Fixed commands.** Each tool's binary and argument list are constants in the
  registry. The only substitutions are framework paths (`{src}`, `{out}`,
  `{config}`) and, for a few tools that need file arguments, the framework's own
  list of written files, each prefixed with `./` so no file name can be read as
  an option. File names are limited to `[A-Za-z0-9._@+- ]` per segment; others
  are skipped. No argument comes from repository text or model output. The
  runner service accepts only a tool id and files; it looks up the command in
  its own registry.
- **No shell.** Tools are started with `spawn` and an argv array.
- **No repository configuration.** Every tool gets a bundled config
  (`apps/backend/linters/configs/`) or a flag that disables discovery
  (`--config`, `--rcfile`, `--isolated`, `--norc`, `--ignore-local-config`,
  `-c`, `--standard`, ...). In addition, known tool config files are never
  copied into any scan directory, including the ones that can run code:
  `eslint.config.js`/`.eslintrc.*`, `.pylintrc` (`init-hook`,
  `load-plugins`), mypy configs (plugins), `.rubocop.yml` (`require:`),
  `phpstan.neon` (bootstrap files), `psalm.xml`, `phpcs.xml` (installed paths),
  `.checkov.yaml` (external checks), `.markdownlint.cjs` (custom rules),
  `.sqlfluff`/`setup.cfg`/`tox.ini`/`pyproject.toml` (Python templater),
  `prisma.config.ts`, `.tflint.hcl` (plugins), `buf.yaml` (plugins, remote
  deps), `.cfnlintrc` (custom rules), `setup.py`, `conftest.py`, `package.json`,
  `go.mod` and more (`TOOL_CONFIG_FILES` in `registry.ts`). The built-in
  secrets probe still scans their diffs. Bundled configs never load plugins
  from the repository; SQLFluff uses the raw templater, PHPStan/Psalm have no
  autoloader or bootstrap, TFLint has no plugins and does not call modules.
- **No network.** The `linter-runner` container is only on the internal
  `linters` Docker network (`internal: true`): no route to the internet,
  Postgres, Redis or the API. Tools are also run with their offline flags
  (TruffleHog `--no-verification --no-update`, detect-secrets `--no-verify`,
  zizmor `--offline`, KICS `--disable-full-descriptions`, Trivy
  `--skip-check-update`, Checkov `--skip-download --skip-results-upload`,
  Go `GOPROXY=off GOTOOLCHAIN=local`), and proxy variables point at a closed
  local port.
- **No secrets.** Each tool gets a new environment: `PATH`, a temp `HOME`, the
  tool's own fixed variables and nothing else. The runner container receives
  no secrets at all (only `LINTER_RUNNER_TOKEN`).
- **Isolation per run.** Each run gets a fresh temp directory containing only
  that tool's files, deleted afterwards. The runner's root filesystem is
  read-only, `/tmp` is a 1 GB tmpfs, it runs as uid 1000 with no capabilities,
  `no-new-privileges`, 2 CPUs, 3 GB memory and 512 processes.
- **Bounded.** Wall-clock timeout per tool (process group killed), CPU-time and
  output-file-size limits through `prlimit`, 8 MB report limit, 2000 raw
  results per report, the result caps above, and at most 2 concurrent runs with
  a bounded queue in the runner.
- **Failure is never clean.** Missing binary: skipped (not installed). Timeout,
  output limit, unexpected exit code, unusable output, runner unreachable:
  failed. Secret scanners never copy the matched value into a finding (Gitleaks
  runs with `--redact`; only detector names are used).
- **Untrusted output.** Reports are parsed as data with type checks; messages
  are bounded to 300 characters with control characters removed.

## Settings

| Setting | Where | Default | Notes |
| --- | --- | --- | --- |
| `REVIEW_LINTERS_ENABLED` | operator env | `true` | `true`/`false` only; any other value fails the review, like the other `REVIEW_*_ENABLED` settings. Frozen into each review plan. |
| `LINTER_RUNNER_URL` | worker env | unset (compose: `http://linter-runner:8080`) | Unset: tools run from the worker's own `PATH` without a network sandbox (development). The default API/worker image contains no tools, so they report "not installed". |
| `LINTER_RUNNER_TOKEN` | worker and runner env | unset | Shared bearer token; recommended. Without it the runner relies on the internal network alone. |
| `LINTERS_TOTAL_TIMEOUT_MS` | worker env | `240000` | 10 000-900 000. |
| `LINTER_RUNNER_CONCURRENCY` | runner env | `2` | 1-8 parallel tool runs. |
| `LINTER_CONFIG_DIR`, `LINTER_PRLIMIT`, `LINTER_TMP_DIR`, `LINTER_RUNNER_PORT` | runner env | set in the image | Bundled config directory, `prlimit` wrapping, temp root, listen port. |
| `linters.enabled`, `linters.disabled` | `.aipr.yml` | on, none | See [`.aipr.yml` reference](aipr-config.md#linters). Read at the PR's base commit. |

## Local CLI

`pullpilot review` runs whichever of these tools are installed on your machine,
over the changed files as the reviewed revision has them (working tree,
`--commit` or the end of `--from/--to`). Missing tools are listed as "not
installed". ESLint and Stylelint are listed as "hosted review only" because
their bundled configs import plugins that are installed only in the runner
image. `--no-linters` skips the pass, and `REVIEW_LINTERS_ENABLED=false` and
`.aipr.yml` `linters:` work as in hosted reviews. Local runs use the same fixed
arguments, bundled configs, temp directories and scrubbed environment, but
there is no network sandbox: they rely on each tool's offline flags. On
Windows, tools installed as npm `.cmd` shims cannot be started without a shell
and are reported as not installed.

## Image size

The API/worker image is unchanged. The new `aipr-linter-runner` image is
estimated at about 3 GB uncompressed (not measured; not built yet): Go
toolchain for gosec (~250 MB), OpenJDK 17 JRE for PMD/Checkstyle/ktlint/detekt
(~200 MB), three Python virtualenvs including Checkov and njsscan/Semgrep
(~700 MB), Node tools (~250 MB), Trivy, TruffleHog and KICS with its queries
(~450 MB), PHP and Ruby runtimes, and the remaining single binaries.

## Deploy

See [DEPLOY.md](../deploy/DEPLOY.md#linters-and-sast-tools-update). In short:
set `LINTER_RUNNER_TOKEN` in `.env.prod`, then
`docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build linter-runner worker`,
check the runner is healthy, every tool resolves on its `PATH`, and the runner
has no network. First build checklist:

- Every download URL and version in the `linter-runner` stage resolves (add
  SHA-256 checks for the release downloads; the repository does not pin
  checksums elsewhere yet).
- Each tool accepts its registry flags (`registry.ts`): run one review on a test
  PR per language and confirm no tool reports "crashed" or "unusable output".
- The npm and pip installs pin top-level versions only; consider lockfiles.

## Tests

`apps/backend/src/services/linters/*.test.ts`: every parser against a realistic
sample report in `__fixtures__/`, selection by language and content, changed-
line filtering, whole-file results, path mapping, timeouts/crashes/missing tools
as skipped or failed, output and result caps, budget handling, opt-outs,
hosted-only tools, fixed arguments and offline flags for every tool, the
scrubbed environment, real process runs (temp directory, timeout, output
limit, abort, per-file tools, `prlimit` wrapping), the runner service (tool by
id only, token, file re-validation), the summary line and the merge rules.
Worker tests cover plan freezing, legacy plans, the operator and repository
switches and folding into AI findings; CLI and dashboard tests cover their
parts.
