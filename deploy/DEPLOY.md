# Deploy to the Contabo VPS

Topology (same pattern as the other apps on this VPS): Docker containers bound to
`127.0.0.1`, fronted by the host Nginx on two subdomains with certbot TLS.

- `reviewer.shehzaib.com`    → web (127.0.0.1:8091)
- `reviewerapi.shehzaib.com` → API + Socket.IO + GitHub webhooks (127.0.0.1:8090)

## 0. One-time prerequisites

1. **DNS**: two A records → `109.123.244.167`: `reviewer` and `reviewerapi`.
2. **GitHub OAuth App** for production (an OAuth app has ONE callback URL, so keep
   the local one separate). Create at github.com/settings/developers with callback:
   `https://reviewerapi.shehzaib.com/api/auth/github/callback`
3. **GitHub App** for the standard installation flow. A PAT remains an optional
   local fallback; it is not required for App installations. Set the App's **Setup URL** to
   `https://reviewerapi.shehzaib.com/api/auth/github-app/callback` and set
   `GITHUB_APP_SLUG` to the App's URL slug. Users must sign in before installing
   the App so its one-time state can link the installation to their account.
   Set its active **Webhook URL** to
   `https://reviewerapi.shehzaib.com/api/webhooks/github` with the same
   `GITHUB_WEBHOOK_SECRET`. Leave **Request user authorization (OAuth) during
   installation** disabled because this application uses a separate OAuth App
   for login. Configure Contents read, Pull requests read/write, Metadata read,
   and subscribe to Pull request and Push events. For PR chat, also subscribe to
   **Issue comment** and **Pull request review comment** events (if GitHub does
   not offer Issue comment, also grant **Issues: Read-only**); see
   [PR chat](../docs/pr-chat.md). For PR feedback learning, also subscribe to
   **Pull request review thread** (and the same review comment event); see
   [PR feedback learning](../docs/pr-feedback-learning.md). See the
   [root setup guide](../README.md#4-configure-github-login-and-the-github-app)
   and step 1b.
4. If ports 8090/8091 are taken on the VPS (`ss -tlnp | grep -E '8090|8091'`),
   change them in `docker-compose.prod.yml` AND the two nginx confs.

## 1. Clone and configure

```bash
ssh root@109.123.244.167
git clone https://gitlab.com/muhammadshehzaib/pull_pilot.git /var/www/ai-pr-reviewer
cd /var/www/ai-pr-reviewer
cp .env.prod.example .env.prod
chmod 600 .env.prod   # holds secrets; must not be world-readable
# fill in: POSTGRES_PASSWORD + ENCRYPTION_KEY + JWT_SECRET (openssl rand -hex 32 each),
# prod OAuth app client id/secret, GITHUB_APP_ID/GITHUB_APP_SLUG, random GITHUB_WEBHOOK_SECRET,
# and the Polar token/secret/product ids (see step 1c); leave GITHUB_ACCESS_TOKEN blank in App mode
nano .env.prod
```

## 1b. GitHub App private key

The backend runs inside a container and cannot see files on the VPS host, so the
key is mounted in explicitly. `secrets/` is gitignored, so `git pull` leaves it alone.

```bash
mkdir -p secrets && chmod 700 secrets
# scp the .pem from your machine, or paste its contents:
nano secrets/github-app.pem      # then Ctrl-D
chmod 600 secrets/github-app.pem
chown 1000:1000 secrets/github-app.pem
```

`docker-compose.prod.yml` maps it to `/run/secrets/github-app.pem` read-only, and
`GITHUB_APP_PRIVATE_KEY_PATH` is already set to that path in the compose file, so
there is nothing to add to `.env.prod` for the key itself — only `GITHUB_APP_ID`.

The backend now runs as the image's `node` user (UID/GID 1000), including database
migrations. The mounted key must be readable by that UID, not world-readable.
After deployment, verify `docker exec aipr-backend id -u` prints `1000` and
`docker exec aipr-backend test -r /run/secrets/github-app.pem` succeeds. Never fix
permissions by reverting the backend to root.

Verify the mount landed:

```bash
docker exec aipr-backend ls -l /run/secrets/
```

On boot the backend logs which mode is active. This is the line to check:

- `🔐 GitHub auth: App mode (App ID ...)` — correct, multi-tenant
- `⚠️  GitHub auth: PAT fallback` — the key is missing or unreadable; check step 1b

## 1c. Polar billing setup

Billing runs through Polar as merchant of record. Do this once, before the first
paid user, and again whenever a price changes.

1. In the Polar dashboard, create four **products** (one per tier per cycle) with
   these prices: Indie `$2/month`, Indie `$10/year`, Team `$5/month`,
   Team `$50/year`. Copy each product id.
2. Add to `.env.prod`:
   - `POLAR_ACCESS_TOKEN` — Polar → Settings → Developers → Access tokens
     (organization token with Checkouts write + webhooks).
   - `POLAR_WEBHOOK_SECRET` — created in the next step.
   - `POLAR_PRODUCT_INDIE_MONTHLY`, `POLAR_PRODUCT_INDIE_YEARLY`,
     `POLAR_PRODUCT_TEAM_MONTHLY`, `POLAR_PRODUCT_TEAM_YEARLY` — the product ids.
   - leave `POLAR_SANDBOX=false`.
3. In Polar → Settings → Webhooks, add endpoint
   `https://reviewerapi.shehzaib.com/api/billing/webhook` and subscribe to the
   `subscription.*` events. Copy the signing secret into `POLAR_WEBHOOK_SECRET`.
4. Redeploy (step 2), then verify checkout end-to-end with a real card in
   sandbox first (`POLAR_SANDBOX=true`) before switching it to production.

Anything Polar fails to deliver is retried by Polar; the handler returns 500 on a
persistence error and 202 on success so retries stop once the row is written.

## 2. Build and start

```bash
# First install only: Compose declares this database volume as external.
docker volume create aipr_aipr_pgdata
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
# backend runs `prisma migrate deploy` automatically on boot
curl -s http://127.0.0.1:8090/health   # {"status":"UP",...}
curl -sI http://127.0.0.1:8091 | head -1
```

Confirm both stores are persistent:

```bash
docker volume ls | grep aipr        # aipr_aipr_pgdata and aipr_redisdata
docker exec aipr-redis redis-cli config get appendonly   # expect: appendonly yes
```

## 3. Nginx + TLS

```bash
cp deploy/nginx/reviewer.shehzaib.com.conf /etc/nginx/sites-available/reviewer.shehzaib.com
cp deploy/nginx/reviewerapi.shehzaib.com.conf /etc/nginx/sites-available/reviewerapi.shehzaib.com
ln -s /etc/nginx/sites-available/reviewer.shehzaib.com /etc/nginx/sites-enabled/
ln -s /etc/nginx/sites-available/reviewerapi.shehzaib.com /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d reviewer.shehzaib.com -d reviewerapi.shehzaib.com
```

## 4. Smoke test

1. `https://reviewer.shehzaib.com` → log in with GitHub (prod OAuth app).
2. Vault page → save the AI key. Choose **Groq** for Groq-issued keys, or
   **xAI Grok** for xAI-issued keys; they use separate settings and endpoints.
3. Connect a repository through the GitHub App and verify its App webhook events
   trigger push and PR reviews. Keep `REPO_POLL_ENABLED=false` in production;
   polling is an explicit local fallback for non-App repositories without webhooks.
4. Check `docker logs -f aipr-backend` while pushing a commit.

## Update to a new version

Hosted investigation (the reviewer finds, searches and reads files itself) is on by default for all
configured providers. It applies to review plans made after the updated backend, worker and web are
deployed; jobs already planned keep their saved choice. To turn it off, set
`REVIEW_INVESTIGATION_ENABLED=false` in `.env.prod` and recreate the API/worker containers. Any value
other than `true` or `false` fails reviews before any model request. The repository must also allow
context. This can make up to five paid model requests per group (Ollama uses its configured server).
Select a tool-capable model; for OpenAI Responses/Codex API models set `OPENAI_MODEL` to an available
model ID. See [investigation rollout and limits](../docs/hosted-investigation.md). No database
migration is needed for this feature.

The provider split adds `20261027000000_groq_provider`. Stop all old API and worker instances and
apply migrations before starting the new backend/worker/frontend together.
Move any Groq endpoint/model overrides from `GROK_*` to `GROQ_*`; old
cross-company URLs are rejected before sending credentials. Existing `GROK`
vaults require users to select the correct company and re-save their key before
reviews use it. Do not relabel encrypted rows directly; provider identity is
authenticated. See the [provider separation rollout](../docs/groq-provider-separation-plan.md).

The unchanged-caller context update adds migration
`20261020000000_context_import_index`. Apply it before the updated backend starts
(the production container already runs `prisma migrate deploy`). Deploy frontend
and backend together to expose discovery coverage in History. New optional
`CONTEXT_INDEX_*` limits are listed in `.env.prod.example`; see
[context discovery](../docs/context-discovery.md) for limits and validation.

```bash
cd /var/www/ai-pr-reviewer && git pull
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Check that `stat -c '%a' .env.prod` prints `600`.

## Notes

The comment-delivery update adds migration `20261021000000_comment_delivery`.
Stop/drain the old backend before rebuilding so old and new posting workers do
not overlap. Keep both database and Redis volumes. The production image generates
Prisma and runs `prisma migrate deploy` before startup. Deploy the frontend with
the backend to show delivery status and the read-only GitHub reconciliation action.
Existing unfinished PR jobs are marked legacy/untracked and skipped; start a new
manual review when needed. Roll back by pausing delivery rather than restarting
an old worker that bypasses tracking. See [comment delivery](../docs/comment-delivery.md)
for recovery, retention, and test-PR verification.

- API and BullMQ worker now run in separate containers. Deploy both `backend`
  and `worker`; the API alone does not consume reviews. See
  [worker isolation](../docs/worker-isolation.md) for local commands, progress
  transport, resource budgets, and the RE2 pattern compatibility change.
- Webhook signature verification is HMAC over the raw body; NODE_ENV=production
  fails closed if GITHUB_WEBHOOK_SECRET is unset.
- Losing ENCRYPTION_KEY makes saved vault keys unrecoverable (users re-save).
- Postgres data persists in the `aipr_pgdata` volume; it is never exposed publicly.
- The BullMQ queue persists in `aipr_redisdata` with `appendonly yes`. Review
  recovery checks for abandoned jobs on worker startup and every minute. Lost
  queue jobs are marked failed after a grace period and tracked quota is returned;
  recovery never automatically reposts comments or regenerates the review.
- Apply `20261022010000_review_recovery` before updated API/workers start. Drain
  old producers/workers during cutover and keep PostgreSQL/Redis volumes. New
  reviews record their exact quota charge for atomic one-time refunds; historical
  untracked charges need an operator audit. See
  [recovery and quota plan](../docs/abandoned-review-recovery-plan.md).
- Failed jobs are retained for `JOB_RETENTION_DAYS` (default 7) in both Redis and
  Postgres, then removed by the sweep that runs every `JOB_SWEEP_INTERVAL_MS`.
  Completed jobs are never swept — they are the review history. Raising
  `JOB_RETENTION_DAYS` keeps failure diagnostics for longer at the cost of disk.
- `secrets/github-app.pem` lives only on the VPS. Back it up separately — if it is
  lost, generate a new key in the App settings and repeat step 1b.

### PR chat update
PR chat answers `@pullpilot` comments on pull requests. It needs no database
migration; idempotency keys and daily counters live in the existing Redis
volume. Deploy the backend and worker together (the worker runs the new
`pr-chat-queue`). In the GitHub App settings, subscribe to the **Issue comment**
and **Pull request review comment** events; installations must accept the
changed event list (and any added permission) before chat works for them.
`REVIEW_CHAT_ENABLED` defaults to `true`; set it to `false` in `.env.prod` and
recreate the API and worker containers to turn chat off. `true`/`false` are the
only accepted values. Daily caps are `REVIEW_CHAT_MAX_REPLIES_PER_PR` (20) and
`REVIEW_CHAT_MAX_REPLIES_PER_REPO` (100). Each answer uses the repository
owner's saved AI key: at most three model requests while file reading is on
(the default), or one with `REVIEW_INVESTIGATION_ENABLED=false`. See
[PR chat](../docs/pr-chat.md).

### PR feedback learning update
Apply migration `20261122010000_pr_feedback_learning` (additive: two new tables;
the production image runs `prisma migrate deploy` on start) and deploy backend,
worker and web together. `REVIEW_PR_FEEDBACK_ENABLED` defaults to `true`; set it
to `false` in `.env.prod` to stop collection (invalid values fail reviews, like the
other `REVIEW_*_ENABLED` settings). In the GitHub App settings, also subscribe to
**Pull request review thread** and **Pull request review comment** events and
approve the change for existing installations; no new repository permission is
needed (Pull requests read and Metadata read already cover reactions, review
threads, compares and permission lookups). Reactions have no webhook, so the worker
polls each PR a bounded number of times. See
[PR feedback learning](../docs/pr-feedback-learning.md).

### Linters and SAST tools update
No migration. This adds a second image, `aipr-linter-runner:local`, built from
the `linter-runner` target of `apps/backend/Dockerfile`, and a `linter-runner`
service on an internal-only `linters` network that the worker joins. The image
holds about 40 pinned tools (expect roughly 3 GB; the first build downloads them
and takes several minutes). The API/worker image does not change.

1. Add `LINTER_RUNNER_TOKEN=$(openssl rand -hex 32)` to `.env.prod`. Optional:
   `REVIEW_LINTERS_ENABLED` (default `true`; only `true`/`false`, invalid values
   fail reviews), `LINTERS_TOTAL_TIMEOUT_MS` (default 240000) and
   `LINTER_RUNNER_CONCURRENCY` (default 2).
2. Build and start: `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build linter-runner worker`.
3. Check: `docker compose -f docker-compose.prod.yml ps linter-runner` shows healthy, and
   `docker exec aipr-linter-runner sh -c 'for t in gitleaks ruff eslint hadolint trivy kics; do command -v $t; done'`
   lists every tool. From the runner, `docker exec aipr-linter-runner node -e "fetch('https://example.com').then(()=>console.log('NETWORK OPEN')).catch(()=>console.log('no network'))"`
   must print `no network`.
4. Review a test PR that changes a Python or JavaScript file: the PR summary
   gains a **Linters & SAST tools** line and the review page lists each tool as
   ran, skipped or failed.

To roll back, set `REVIEW_LINTERS_ENABLED=false` (reviews already planned keep
their frozen results) or stop the `linter-runner` service; the worker then
records every tool as failed with "runner unavailable", never as clean. See
[Linters and SAST tools](../docs/linters.md).

### DeepSeek / Ollama provider update
Apply migration 20261028000000_deepseek_ollama and deploy the backend, worker and web together. See [configuration and rollout](../docs/provider-expansion-and-landing-plan.md) for DEEPSEEK_* and OLLAMA_* settings, keyless local setup and host/container reachability. The update does not install Ollama or download any model.
