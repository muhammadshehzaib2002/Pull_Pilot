# Pull Pilot web dashboard

This Next.js app uses the backend API for GitHub login, saved provider settings,
repository management, review history, and live updates.

Follow the [root setup guide](../../README.md#getting-started) first. It covers
the database, Redis, migrations, GitHub OAuth App, GitHub App, and review worker.
Run these commands from the repository root:

```bash
npm ci
cp apps/web/.env.example apps/web/.env.local
npm run dev:web
```

Use `Copy-Item` instead of `cp` in PowerShell if preferred. Open
[http://localhost:3000](http://localhost:3000). Run `npm run dev:backend` and
`npm run dev:worker` in separate terminals for working reviews.

## Environment

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_BACKEND_URL` | Browser-accessible API origin; defaults to `http://localhost:4000`. Keep consistent with backend `BACKEND_URL`. |
| `NEXT_PUBLIC_CODE_RETENTION_HOURS` | Published code-retention setting; match backend `CONTEXT_RETENTION_HOURS`. |
| `NEXT_PUBLIC_UMAMI_SRC` / `NEXT_PUBLIC_UMAMI_WEBSITE_ID` | Optional HTTPS analytics script and website ID; leave blank to disable analytics. |

These values are public and embedded at build time. Restart the dev server after
changing them; rebuild for production. Keep AI keys, GitHub credentials, and
backend secrets out of web environment variables. Save provider keys through
the Vault page.

## Checks and deployment

```bash
npm run --workspace=apps/web test
npm run --workspace=apps/web lint
npm run --workspace=apps/web build
```

The repository includes a Docker deployment for the web, API, and worker; see
[deployment instructions](../../deploy/DEPLOY.md). The web source is under
`src/app/`, with shared components under `src/components/`.
