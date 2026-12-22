# AI PR Reviewer

Review before you push with the coding agent you already use. Install Pull Pilot,
add its agent skills to your Git project, then just ask for a review. Pull Pilot
supplies file selection and rules; your agent investigates and reports findings.

Supports **OpenAI**, **Google Gemini**, **Anthropic Claude**, **xAI Grok**, **Groq**, **DeepSeek**, and operator-configured **Ollama** out of the box.

**Get started:** install [Pull Pilot from npm](https://www.npmjs.com/package/pullpilot)
and run the agent setup from your Git project's root:

```sh
npm install -g pullpilot
pullpilot agents install all
```

Open your project in your coding agent, start a new session, and say:

> Review my changes with Pull Pilot

Use `all` or a specific agent: `claude`, `codex`, `copilot`, `gemini`, `windsurf`,
`cursor` or `cline`. To audit unchanged files too, ask **Audit this project with
Pull Pilot**. In Windows PowerShell, use `npm.cmd` and `pullpilot.cmd` if script
execution is blocked.

Agent installation requires CLI **1.2.0+** (`pullpilot --version`).
**1.3.0 is available from npm**, with `agents install`, `delegate review`, file reading by default and local linters.
The [local setup guide](https://reviewer.shehzaib.com/local-review) also offers
the checked archive, a pinned source build and a manual prompt fallback for older CLIs.
Delegated review uses your agent's model with no separate Pull Pilot provider API
key. No backend checkout, database or build is needed for the npm CLI.

For automatic GitHub PR reviews, connect a repository, configure your AI provider,
and install the GitHub App. Findings appear as inline comments and in the dashboard.

**Results so far, in one page:** [benchmark results](docs/benchmark-results.md).

GitLab checks backend, frontend, CLI packaging and offline benchmarks on branch
pushes and merge requests. See [automatic checks and their limits](docs/gitlab-ci.md).

To run Pull Pilot on your own GitLab merge requests and download review reports,
use the [GitLab review template](docs/gitlab-merge-request-review.md).

The [review-quality benchmark](benchmarks/README.md) contains 192 paired buggy/fixed
changes, including reconstructions from six pinned public bug-fix PRs. It supports
offline scanners, live AI runs, usage/cost accounting, explicit finding adjudication,
and matched-input competitor imports. The checked-in scanner baseline is not a
measurement of full AI review accuracy.
An [Alibaba Open Code Review pilot](benchmarks/results/alibaba-pilot-20261022/README.md)
adds a pinned local comparison runner and audited Gemini results, including
provider failures and unattempted cases.
Fifty domain regressions cover payments, orders, products, disposable SQLite
databases, and faulty tests; each has an executable reproduction and fixed control.

AI-generated tests are available as editable, downloadable drafts. Automatic test
PR creation is disabled because customer CI isolation has not been established.
Local reviews can optionally run a generated test per finding in a no-network temporary copy
(`pullpilot review --prove`); this executes model-written code, see [prove findings](docs/prove-findings.md).
See the [customer safety and capacity verification](docs/customer-safety-capacity-verification.md)
for checked isolation boundaries, test results, and outstanding launch requirements.

<p align="center">
  <a href="https://gitlab.com/muhammadshehzaib/pull_pilot"><img src="https://img.shields.io/badge/Source-GitLab-FC6D26?style=for-the-badge&logo=gitlab&logoColor=white" alt="Source on GitLab"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js%2016-000000?logo=nextdotjs&logoColor=white" alt="Next.js 16">
  <img src="https://img.shields.io/badge/Express%205-000000?logo=express&logoColor=white" alt="Express 5">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Prisma-2D3748?logo=prisma&logoColor=white" alt="Prisma">
  <img src="https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL">
  <img src="https://img.shields.io/badge/Redis-DC382D?logo=redis&logoColor=white" alt="Redis">
  <img src="https://img.shields.io/badge/Socket.IO-010101?logo=socketdotio&logoColor=white" alt="Socket.IO">
</p>

---

## Features

Candidate AI findings now receive a separate source-backed model check before
publication in the API-backed provider pipeline. The check is enabled by default,
adds usage/latency for nonempty reviews, and exposes unverifiable findings as
incomplete coverage. It is not independent verification or a measured accuracy
improvement. See [behavior, rollout and evaluation limits](docs/finding-verification.md).

Repeated defect reports now need a shared source occurrence before they can be
merged. An optional additional search checks for omitted defects before
verification; it stays off by default after a capped Codex development comparison
showed no recall gain. See [implementation and live results](docs/additional-review.md).

Language-specific review guidance and path-scoped owner rules are available behind an opt-in rollout setting. The current source includes 21 packs across source languages, schemas and configuration formats. See [configuration, supported packs and deployment](docs/language-specific-review-rules.md) and the [incremental language expansion plan](docs/language-coverage-plan.md). New source features require a separate CLI release and backend deployment.

- **Automatic PR / push reviews** — receives GitHub App webhooks and queues reviews; PR findings can be posted as inline comments, while push findings are available in the dashboard
- **Repository context beyond the diff** — indexes supported static imports from eligible changed and unchanged JS/TS, Python, Go, Java and Kotlin files to find dependencies, incoming importers, related tests and labeled package neighbours. Discovery and prompt limits are separate; unsupported resolution and partial coverage are disclosed. See [context discovery](docs/context-discovery.md).
- **Read-only code investigation (on by default, all providers)** — find files, search source and read numbered lines using Claude, OpenAI Responses/Codex API models, Gemini, Grok, Groq, DeepSeek or tool-capable Ollama models. Hosted reads use the exact review commit; `pullpilot review` reads files by default from CLI 1.3.0 (`--no-investigate` turns it off), and keyless `context` commands serve Codex/Claude Code. Calls and source are bounded and partial investigation is disclosed. See [rollout and limits](docs/hosted-investigation.md).
- **Grouped AI reviews and file coverage** — reviews related changed files in bounded groups, saves each answer for retries, and shows reviewed, failed, skipped, and pending files in history. See [grouping, limits, and rollout](docs/grouped-review-plan.md).
- **Learned project conventions** — without any `.aipr.yml`, reviews learn the repository's own rules from `CLAUDE.md`/`AGENTS.md`-style docs, from patterns most of the code follows, and from past `fix:` commits, each with its evidence. Advisory, on by default in the CLI (`pullpilot rules discover`), opt-in for hosted reviews. See [rule discovery](docs/rule-discovery.md).
- **Learning from your own history** — `pullpilot findings dismiss` keeps a rejected finding from coming back (committable `.pullpilot/dismissed.json`), `findings accept` records owner decisions the reviewer must not re-raise, and past fix commits plus an optional bug list mark the areas that have bitten you before. Offline and deterministic. See [history learning](docs/history-learning.md).
- **42 linters and SAST tools** — Gitleaks, TruffleHog, Bandit, gosec, Checkov, Trivy, KICS, zizmor, Psalm, ESLint (+ security plugin), Ruff, Pylint, mypy, RuboCop, PHPStan, PMD, ShellCheck, Hadolint, actionlint, SQLFluff and more run on the changed files in an isolated, no-network runner with fixed arguments and bundled configs. Only results on changed lines are reported; tools that did not run are shown as skipped or failed, never clean. See [linters and SAST tools](docs/linters.md).
- **Repository rules via `.aipr.yml`** — define engineering guidelines ("Never log secrets", "All public functions need explicit return types") and severity thresholds; the reviewer enforces them on every PR and quotes the broken rule in the finding
- **Multi-provider AI** — pick OpenAI, Gemini, Claude, xAI Grok, Groq, DeepSeek or Ollama per user; switch any time
- **Encrypted key vault** — your AI API key is stored AES-256-GCM encrypted; the plaintext only exists in memory during a job
- **GitHub OAuth login** — sign in with GitHub, no passwords
- **CSRF-protected GitHub OAuth** — validates a one-time OAuth `state` value before establishing a session
- **User-linked GitHub App installations** — installation claims are tied to the authenticated GitHub user and verified against GitHub's signed installation webhook before repositories are linked
- **Per-user repo management** — repositories are scoped to their owner and GitHub repository ID; webhook routing refuses ambiguous ownership instead of crossing tenants
- **Verified private-repository access** — GitHub confirms the signed-in user's effective read permission before manual connection/reconnection, private review reads, and worker processing. Server-token access alone grants no user access. See [authorization behavior and rollout](docs/repository-access-plan.md).
- **Manual review trigger** — fire off a review for any PR on demand from the dashboard
- **Live dashboard** — Socket.IO streams every step (`fetching diff → building context → AI dispatching → posting comments`) in real time
- **GitHub App Integration (Pull Pilot)** — 1-click installation across individual repositories or entire organizations with automated PR & push webhooks
- **Review lifecycle and retries** — persisted progress states, cancellation and timeout handling, and a distinct retrying state for transient failures
- **Webhook idempotency** — review identity includes the repository, event/reference, and commit SHA so duplicate deliveries do not enqueue duplicate reviews
- **Unlimited public and private reviews** — no monthly private-review cap or limit on connected private repositories. Manual, webhook, and polling-triggered reviews record usage atomically; bring your own AI provider key.
- **Background processing** — BullMQ + Redis with retries, exponential backoff, and bounded concurrency
- **Local reviews in Claude Code, Codex and Cursor** — the `pullpilot` CLI reviews workspace changes, a commit or a branch before you push, with your own provider or delegated to the coding agent's model. See [the plugin guide](plugins/pull-pilot/README.md).

---

## Architecture

Review comment delivery now uses encrypted saved plans, per-comment receipts, and GitHub recovery markers. Retries reuse the original review and confirmed comments; ambiguous sends are reconciled without automatically posting them again. History shows delivery status and supports checking existing comments. Apply the comment-delivery migration and stop old workers before cutover; see [behavior, recovery, deployment, and limits](docs/comment-delivery.md).

Engineering Health (Phase 10) adds tenant-scoped metric cards, 7/30/90-day UTC reporting, daily/weekly risk trends, repository breakdowns, and supporting-review drilldowns while preserving the live feed and usage meter. Completion-time numeric snapshots are immutable and idempotent. Missing evidence and approximate legacy dates are disclosed rather than counted as passing scans. Fix counts are developer-reported, not independently verified prevention; risk trends are not claims of overall code-quality improvement. Apply the engineering-health migration before deploying the new API/worker; see [metric definitions, deployment, backfill, limits, and tests](docs/engineering-health.md).

Behavioral verification (Phase 6) supports owner-approved scenarios in repository-owner CI with a network-disabled browser container. Public mode uses an existing trusted preview; the opt-in [sandbox executor](docs/behavioral-sandbox.md) automatically builds a disposable preview/database and supports synthetic login, approved data changes, mock checkout and server-state assertions. Explainable PR risk (Phase 7) adds a versioned advisory score, per-signal explanations and separate evidence coverage/confidence. Existing reports remain compatible. Enabling execution requires an owner-installed workflow, GitHub App permissions, OIDC configuration and the database migration; see [setup, limits and verification](docs/behavioral-verification.md).

Historical intelligence (Phase 8) adds explicit finding feedback, recurring cross-PR patterns, and opt-in repository memory. History now exposes feedback and insights, with durable finding snapshots, concurrent-edit protection, bounded retention, and untrusted historical context separated from owner rules. Apply the historical integrity migration before deploying; see [setup, safety boundaries, and tests](docs/historical-intelligence.md). Historical context is not independent verification or demonstrated improvement in review accuracy.

The developer feedback loop (Phase 9) adds Helpful / Not useful, independent dismissal and reported-fix workflows, confirmed finding-to-rule conversion, and opt-in explainable presentation adaptation. Original findings, severity, security evidence, and risk scores remain unchanged. Apply the developer-feedback-loop migration and deploy the updated rule editor/API together; see [deployment, behavior, safety, and verification](docs/developer-feedback-loop.md).

```
┌──────────────────┐       ┌──────────────────┐       ┌──────────────────┐
│   Next.js Web    │◄──────│  Express API     │──────►│   PostgreSQL     │
│   (dashboard)    │ HTTP  │  (auth, vault,   │       │   (Prisma)       │
│                  │       │   repos, hooks)  │       └──────────────────┘
└────────┬─────────┘       └────────┬─────────┘
         │                          │
         │  Socket.IO               │ enqueue
         │  (job updates)           ▼
         │                 ┌──────────────────┐       ┌──────────────────┐
         └─────────────────│   BullMQ Queue   │◄──────│   Redis          │
                           └────────┬─────────┘       └──────────────────┘
                                    │ dequeue
                                    ▼
                           ┌──────────────────┐
                           │ Analysis Worker  │──────► GitHub (fetch diff,
                           │                  │        repo tree, post review)
                           │ ├ context engine │──────► AI Provider
                           │ │ (import graph, │        (configured provider)
                           │ │  related files)│
                           └──────────────────┘
```

### How a review runs

1. GitHub webhook (or manual trigger) enqueues a job
2. Worker fetches the PR diff and filters it through your `ignore` globs
3. **Context engine**: reads the exact commit tree, reuses encrypted parsed imports, and indexes missing eligible source files within deployment limits. It selects incoming importers, dependencies, and related tests before loading their contents under the prompt file/token budgets.
4. Related changed files are grouped within deployment limits. Each complete group diff + selected context + your `.aipr.yml` guidelines is sent to the configured AI provider, with an encrypted answer checkpoint and file coverage recorded per group.
5. Findings are deduped, severity-filtered, and posted as inline PR comments + a summary comment
6. Results are persisted and streamed to the dashboard over Socket.IO

### Review lifecycle

Each accepted review is persisted through the worker lifecycle:

```text
QUEUED → FETCHING → ANALYZING → GENERATING → POSTING → COMPLETED
                         │             │           │
                         └──── transient failure ──→ RETRYING → FETCHING
```

`FAILED` is used when attempts are exhausted. `CANCELLED` and `TIMEOUT` represent reviews stopped by a user or by the configured review timeout; `SKIPPED` is used when a review cannot or should not proceed (for example, a missing API key or revoked repository access). Retries keep the job non-terminal while another attempt is scheduled.

Webhook-triggered reviews are deduplicated by repository, event type, reference, and commit SHA. Usage is reserved atomically when a review is accepted, rather than charged again when the worker completes it. Installation ownership is established through the authenticated GitHub App setup flow and checked against the signed installation webhook before repository access is linked.

### Stack

- **Backend:** Node.js, Express 5, TypeScript, Prisma, PostgreSQL, Redis, BullMQ, Socket.IO, Octokit
- **Frontend:** Next.js 16, React 19, Framer Motion, Lucide icons, socket.io-client
- **AI SDKs:** `openai`, `@google/generative-ai`, `@anthropic-ai/sdk`, xAI via OpenAI-compatible API
- **Auth:** GitHub OAuth + JWT (httpOnly cookies)
- **Crypto:** AES-256-GCM for vault encryption (Node `crypto`)

---

## Getting Started

### Prerequisites

- Node.js 20.19+ in the 20.x series, or 22.12+ (production Docker uses Node 22)
- Docker with Docker Compose (for Postgres + Redis)
- A GitHub OAuth App for login and a GitHub App for repository access and webhooks (configuration below)
- A public HTTPS tunnel to the local API, or a deployed API URL, so GitHub can deliver App webhooks
- A cloud AI API key, or an Ollama server reachable from the backend with an installed model

### 1. Clone and install

```bash
git clone https://gitlab.com/muhammadshehzaib/pull_pilot.git
cd pull_pilot
npm ci
```

### 2. Start Postgres + Redis

```bash
docker compose up -d postgres redis
```

This starts:

- Postgres on `localhost:5432` (db: `ai_reviewer_db`, user: `reviewer_user`)
- Redis on `localhost:6379`

### 3. Create local environment files

Run from the repository root. Both example files are committed:

```bash
cp apps/backend/.env.example apps/backend/.env
cp apps/web/.env.example apps/web/.env.local
```

PowerShell users can use `Copy-Item` in place of `cp`. Edit
`apps/backend/.env` and `apps/web/.env.local`; do not commit either file.
The backend and worker read the same backend environment file. An existing root
`.env` or shell variable takes precedence, so remove conflicting values there.

Set these backend variables:

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | Pre-filled to match docker-compose |
| `REDIS_HOST` / `REDIS_PORT` | yes | Defaults are fine |
| `ENCRYPTION_KEY` | yes | Generate a strong secret; keep it stable so saved keys and encrypted review data remain readable |
| `JWT_SECRET` | yes | Generate a separate strong secret for signing auth cookies |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | yes | From the separate GitHub OAuth App used for login |
| `GITHUB_APP_ID` / `GITHUB_APP_SLUG` | yes for App setup | Your own GitHub App's numeric ID and URL slug; replace the example slug |
| `GITHUB_APP_PRIVATE_KEY_PATH` | yes, or use the inline key variable | Absolute path to the GitHub App's downloaded PEM file; keep the file outside tracked source |
| `GITHUB_APP_PRIVATE_KEY` | alternative | Raw/escaped-newline PEM or base64 PEM; leave unset when using the key path |
| `GITHUB_WEBHOOK_SECRET` | yes | Match the webhook secret configured on your GitHub App |
| `BACKEND_URL` / `FRONTEND_URL` | yes | API URL and browser origin; see the local App URL setup below |
| `GITHUB_ACCESS_TOKEN` | no | Legacy local fallback only; leave blank for GitHub App installations |
| `CLAUDE_MODEL`, `GROK_MODEL`, `GROQ_MODEL` | no | Override provider model defaults |
| `GROK_BASE_URL`, `GROQ_BASE_URL` | no | Separate official xAI and Groq endpoints; cross-company overrides are rejected |
| `DEEPSEEK_BASE_URL`, `DEEPSEEK_MODEL` | no | DeepSeek HTTPS API and deployment model (default `deepseek-flash`) |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | no | Operator-run Ollama server reachable from the backend; install/pull the selected model first |
| `CONTEXT_MAX_HOPS` / `CONTEXT_MAX_FILES` / `CONTEXT_MAX_TOKENS` | no | Platform ceilings for the context engine (defaults: `2` / `25` / `30000`) |
| `CONTEXT_RETENTION_HOURS` | no | How long cached repo files are kept; `0` = keep until disconnect (default) |

Generate each of `ENCRYPTION_KEY`, `JWT_SECRET`, and `GITHUB_WEBHOOK_SECRET`
separately with this cross-platform command, then paste each result into the
appropriate setting:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

The web template sets `NEXT_PUBLIC_BACKEND_URL=http://localhost:4000`.
If you change the API URL, update this value too and restart the web dev server.
Public web variables are embedded during production builds, so rebuild the web
app when they change. Save cloud provider keys through the **Vault** page, rather
than adding them to the web environment file. Billing variables are optional for
local free-plan use; configure Polar before using paid checkout.

### 4. Configure GitHub login and the GitHub App

Login and repository access use two separate registrations in this codebase.

**OAuth App (sign-in):** create an OAuth App in
[GitHub Developer settings](https://github.com/settings/developers). For the
local setup below, set its homepage to `http://localhost:3000` and its
**Authorization callback URL** to
`http://localhost:4000/api/auth/github/callback`. Copy its client ID and client
secret into `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

**GitHub App (repositories):** register your own App following
[GitHub's registration guide](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app).
Start an HTTPS tunnel forwarding to port `4000`. Replace `YOUR-TUNNEL-HOST`
below with the hostname assigned by your tunnel:

| GitHub App setting | Local development value |
|---|---|
| Homepage URL | `http://localhost:3000` |
| Setup URL | `http://localhost:4000/api/auth/github-app/callback` |
| Webhook URL | `https://YOUR-TUNNEL-HOST/api/webhooks/github` |
| Webhook secret | Same value as `GITHUB_WEBHOOK_SECRET` |
| Webhooks active / SSL verification | Enabled |
| Request user authorization (OAuth) during installation | Disabled; login uses the separate OAuth App |

The browser uses localhost for login and setup callbacks; only webhook delivery
uses the tunnel in this arrangement. Keep `BACKEND_URL=http://localhost:4000`,
`FRONTEND_URL=http://localhost:3000`, and the web API URL on localhost together.
GitHub cannot send webhooks directly to localhost. Keep the tunnel running and
update the App's webhook URL if its hostname changes.

For a deployed installation, use your public HTTPS frontend and backend origins
throughout, including both callbacks and `NEXT_PUBLIC_BACKEND_URL`. The App's
[Setup URL](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url)
is distinct from the OAuth login callback.

For standard reviews, configure these **Repository permissions**:

- **Contents: Read-only** to fetch diffs and source files and receive push events.
- **Pull requests: Read & write** to read PRs and post review/summary comments.
- **Metadata: Read-only** to identify repositories and verify user access.

Subscribe to **Pull request** and **Push** events. GitHub App installation and
installation-repository events are also handled by the backend. For
[PR chat](docs/pr-chat.md) (`@pullpilot` questions in PR comments), also
subscribe to **Issue comment** and **Pull request review comment** events; if
GitHub does not offer Issue comment, also grant **Issues: Read-only**. For
[PR feedback learning](docs/pr-feedback-learning.md), also subscribe to **Pull
request review thread** and **Pull request review comment** (optional; without
them only pushes, merges and polls refresh feedback). Generate a
private key and set `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, and
`GITHUB_APP_PRIVATE_KEY_PATH` in the backend environment. The API and worker both
need access to that PEM file. Standard App reviews do not require a PAT or a
separate per-repository webhook. Optional behavioral execution needs additional
permissions and owner CI setup; see [behavioral verification](docs/behavioral-verification.md).

### 5. Initialize the database

```bash
npm run -w apps/backend prisma:generate
npm exec --workspace=apps/backend -- prisma migrate deploy
```

This applies the committed migrations. Use `npm run -w apps/backend prisma:migrate`
only when developing a schema change and creating a new migration.

### 6. Run the API, worker, and web app

Run each command in its own terminal, from the repository root:

```bash
npm run dev:backend     # API on http://localhost:4000
npm run dev:worker      # Executes queued reviews and background maintenance
npm run dev:web         # Web on http://localhost:3000
```

The API does not run the review worker itself. Without `dev:worker`, accepted
reviews stay queued. Check `http://localhost:4000/health` for the API's `UP`
response; this endpoint does not establish that the worker or GitHub is ready.

### 7. Sign in, save a provider, and install on a repository

1. Open `http://localhost:3000` and sign in with GitHub.
2. Open `/vault`, select the provider that issued your key, and save it. For
   Ollama, first configure an accessible server and pull `OLLAMA_MODEL`; then
   select Ollama and save the configuration (a key is optional).
3. Start installation through the app's **Install GitHub App** link, or visit
   `http://localhost:4000/api/auth/github-app/install` while signed in. Select
   the repositories to authorize. Start here so the one-time installation state
   can link the GitHub installation to your user.
4. GitHub delivers a signed installation webhook, then redirects your browser to
   the setup callback. Authorized repositories appear on `/repositories` after
   linking. If the callback says GitHub has not confirmed the installation, check
   webhook delivery and retry the installation flow after delivery succeeds.
5. Open or update a PR on an authorized repository. Watch progress on `/dashboard`
   and results in `/history`. You can also use **Audit** on `/repositories` to
   queue a PR or branch review manually. Branch reviews show findings in the
   dashboard; PR reviews can post inline findings and a summary on GitHub.

### Troubleshooting

- **Reviews remain queued:** start the worker and check that API and worker use
  the same database, Redis, and encryption settings.
- **Installation cannot link / no automatic reviews:** inspect the GitHub App's
  recent webhook deliveries, tunnel URL, selected repositories, and shared secret.
- **OAuth callback fails:** check the OAuth App callback against `BACKEND_URL`;
  keep browser API requests on the same hostname used for login.
- **API says PAT fallback:** check the App ID and readable PEM path. App mode
  should appear in the API startup log.

### Legacy local PAT fallback

The manual repository form still supports local development with
`GITHUB_ACCESS_TOKEN`. This is an optional fallback, not the GitHub App setup:
the token must have repository access and permission to manage repository
webhooks. Private access must also be verifiable for the signed-in GitHub user.
If the backend cannot receive webhooks, use manual audits; an optional local
poller (`REPO_POLL_ENABLED=true`) covers non-App repositories without webhooks.
Keep polling disabled in production.

### Production deployment

See [deploy/DEPLOY.md](deploy/DEPLOY.md). The production Compose file builds the
API, separate worker, and web app. Its public domains and Nginx files currently
target the maintainer's VPS; replace them for your deployment before building.
Copy `.env.prod.example` to `.env.prod`, configure the App and its mounted PEM,
and create the external Postgres volume described in that guide. Existing
installations should also follow its migration and worker cutover instructions.

---

## API Reference

All endpoints under `/api`. Auth-protected routes require either the `auth_token` cookie (set by OAuth) or `Authorization: Bearer <jwt>`.

### Auth

| Method | Path | Description |
|---|---|---|
| GET | `/auth/github` | Start GitHub OAuth |
| GET | `/auth/github/callback` | Validates OAuth `state`, sets the session cookie, and redirects to the dashboard |
| GET | `/auth/github-app/install` | Start or continue the authenticated GitHub App installation flow |
| GET | `/auth/github-app/callback` | Validate and complete the GitHub App installation claim |
| GET | `/auth/me` | Current user 🔒 |
| POST | `/auth/logout` | Clear auth cookie |

### Vault

| Method | Path | Description |
|---|---|---|
| GET | `/vault` | Get current provider (never returns the key) 🔒 |
| PUT | `/vault` | Set/update `{provider, apiKey}` 🔒 |
| DELETE | `/vault` | Remove saved key 🔒 |

### Repositories

| Method | Path | Description |
|---|---|---|
| GET | `/repositories` | List your connected repos 🔒 |
| POST | `/repositories` | Legacy manual connection with `{fullName: "owner/repo"}`; attempts a repository webhook. Use App installation for the standard setup. 🔒 |
| DELETE | `/repositories/:id` | Deactivate, cancel active reviews, and clear copied context; remove a separate repository webhook if one exists. Does not uninstall the GitHub App. 🔒 |
| POST | `/repositories/:id/analyze` | Manually trigger a review for `{pullNumber}` or `{headSha, baseSha}` 🔒 |

### Webhooks

| Method | Path | Description |
|---|---|---|
| POST | `/webhooks/github` | GitHub sends `pull_request` + `push` events here. HMAC-verified. |

### Billing

| Method | Path | Description |
|---|---|---|
| GET | `/billing/plans` | Available plans |
| GET | `/billing/usage` | Current usage 🔒 |
| POST | `/billing/checkout` | Start a Polar checkout session 🔒 |
| POST | `/billing/webhook` | Polar billing webhook (HMAC-verified) |

---

## Project Structure

```
Pull_Pilot/
├── apps/
│   ├── backend/                    # Express API + BullMQ worker
│   │   ├── prisma/schema.prisma    # User, Vault, Subscription, Installation,
│   │   │                           # Repository, CachedFile, AnalysisJob, UsageLedger
│   │   └── src/
│   │       ├── config/             # prisma, redis, queue, socket
│   │       ├── controllers/        # auth, vault, repository, webhook, billing
│   │       ├── middlewares/        # auth (JWT), github-verify (HMAC)
│   │       ├── routes/             # express routers
│   │       ├── services/
│   │       │   ├── ai/             # ai-factory, providers (gemini, openai,
│   │       │   │                   # claude, grok, groq, deepseek, ollama), taxonomy/dedupe,
│   │       │   │                   # context-prompt
│   │       │   ├── auth.service.ts
│   │       │   ├── config.service.ts          # .aipr.yml parsing
│   │       │   ├── context-builder.ts         # context orchestration
│   │       │   ├── import-graph.service.ts    # import extraction + resolution
│   │       │   ├── context-retrieval.service.ts # related-file discovery (BFS)
│   │       │   ├── repository-context-cache.service.ts # encrypted file cache
│   │       │   ├── diff-filter.service.ts     # ignore globs
│   │       │   ├── encryption.service.ts
│   │       │   └── github.service.ts
│   │       ├── workers/            # analysis, repo-poller, retention sweeps
│   │       └── index.ts
│   └── web/                        # Next.js dashboard
│       └── src/app/                # dashboard, repositories, history, vault, ...
├── docker-compose.yml              # Postgres + Redis
└── package.json                    # npm workspaces root
```

---

## Data Model

- **User** — GitHub identity (`githubId`, `username`, `email`, `avatarUrl`)
- **Vault** — encrypted AI API key + provider preference (one per user)
- **Subscription** — Polar subscription state and plan information
- **Installation** — GitHub App installation linked to its owning user, with the GitHub account that initiated installation recorded for verification
- **InstallationClaim** — short-lived, one-time OAuth-style claim used to bind GitHub App setup to the signed-in user
- **Repository** — GitHub repo scoped by stable GitHub repository ID and installation/owner (`fullName`, `webhookId`, `isActive`)
- **CachedFile** — encrypted source-file cache used by the context engine, keyed by git blob SHA
- **AnalysisJob** — one row per review (PR or commit). Tracks lifecycle status (`QUEUED`, `FETCHING`, `ANALYZING`, `GENERATING`, `POSTING`, `RETRYING`, `COMPLETED`, `FAILED`, `SKIPPED`, `CANCELLED`, or `TIMEOUT`; `RUNNING` remains for legacy jobs), commit SHA, and findings
- **UsageLedger** — per-installation or per-user monthly usage counters, reserved atomically when a review is accepted

---

## Repository Configuration (`.aipr.yml`)

Place `.aipr.yml` or `.aipr.yaml` at the repository root or under `.github/`.
PR reviews read the target repository's configuration at the PR base commit;
changes to configuration in that PR take effect after merging. Push reviews
read configuration at the pushed commit.

```yaml
min_severity: medium          # findings below this are dropped
ignore:
  - "dist/**"
  - "package-lock.json"
guidelines:                   # enforced as user rules on every review
  - "Never log secrets or PII"
  - "All public functions must have explicit return types"
context:                      # codebase context engine
  enabled: true
  max_hops: 2                 # dependency-graph walk depth
  max_files: 25
  max_tokens: 30000
```

See [docs/aipr-config.md](docs/aipr-config.md) for the full reference. The parser
accepts a legacy `language` field, but the review pipeline does not use it to
select an output language; it is not a supported language setting.

---

## Security Notes

- AI API keys are encrypted at rest with AES-256-GCM, using a key derived from `ENCRYPTION_KEY` via scrypt. The encryption key itself is never persisted.
- JWT auth cookies are `httpOnly`, `sameSite=lax`, and `secure` in production.
- Inbound GitHub webhooks are HMAC-verified using `GITHUB_WEBHOOK_SECRET` (timing-safe compare).
- CORS is scoped to `FRONTEND_URL` with credentials enabled.
- Standard repository access uses short-lived GitHub App installation tokens. Keep the App PEM and deployment secrets out of Git; `GITHUB_ACCESS_TOKEN` is only an optional legacy local fallback.

---

## License

[AGPL-3.0](LICENSE) - GNU Affero General Public License v3.0

### DeepSeek and Ollama
DeepSeek uses its own cloud key. Ollama uses a deployment-configured server and model; local Ollama requires no key. See [provider configuration and rollout](docs/provider-expansion-and-landing-plan.md) for settings, container networking and the enum migration.
