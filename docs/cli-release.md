# Build and distribute the standalone CLI

The CLI package ships a compiled subset of the backend review engine, its
TypeScript source, the AGPL license and the bounded scanner worker modules.
Runtime dependencies are ordinary registry packages. No backend checkout,
database, Redis or install-time compilation is needed by the person installing
the archive. The existing backend remains the engine's source of truth.

## Publish from GitHub

The workflow is ready in `docs/cli-publish.workflow.yml` but not switched on yet: copy it to
`.github/workflows/cli-publish.yml` (GitHub's "Add file" page works). After that, pushing a tag
`cli-vX.Y.Z` that matches `packages/cli/package.json` tests and publishes to npm with provenance.
No token is stored. Set this up once on npmjs.com: package `pullpilot`, Settings, Trusted publishing,
GitHub Actions, user `muhammadshehzaib2002`, repository `Pull_Pilot`, workflow `cli-publish.yml`,
and allow `npm publish`. A new setup expires unless a publish succeeds within 2 days.

## Prepare an archive

From the repository root:

```sh
npm ci --ignore-scripts
npm run cli:build
npm run cli:test
npm run cli:package:test
npm run cli:pack
```

Previous release `pullpilot@1.1.1` was published to the public npm registry on 2026-10-24.
Anonymous metadata and tarball downloads, the `latest` tag, archive integrity,
and a fresh global installation outside the checkout were verified. Version/help,
delegated file selection and full-project scan groups passed using the registry
installation, without AI requests. The tarball SHA-256 is
`7ed5a3356ef964a493657345539dd95c87cf4740c716d97e92fe6e447a427070`.
The website leads with `npm install -g pullpilot`, agent skills installation and
a short review request. The checked archive and pinned source build remain
available as alternative installation methods.

**1.3.0 is the current npm release (published 2026-11-23 20:27 UTC).** npm served it a few minutes after
`+ pullpilot@1.3.0`; its SHA-512 and SHA-1 match the checked archive below, a fresh install from npm with
an empty cache printed `1.3.0` and the new options, and the website archive at
`/downloads/pullpilot/pullpilot-1.3.0.tgz` (with a `SHA256SUMS` line, 1.2.0 kept) matches the same
SHA-256. The GitLab release job for tag `cli-v1.3.0` did not run: the account's CI minutes were used up
(`ci_quota_exceeded`).

**1.3.0 (prepared 2026-11-24).** `pullpilot review` reads related files by default
(`--no-investigate` turns it off), runs the linters and scanners installed on the machine on changed files
(`--no-linters` turns them off), and carries the newer review engine (security labels from the second
check, disputed security findings kept as "worth a look", removed security checks reviewed). Checked on
Windows: CLI build, 120 CLI tests, 5 release-publisher tests, the external-install package test and
`npm publish --dry-run` all passed. `pullpilot-1.3.0.tgz` has 194 files, 394,461 bytes, SHA-256
`9e4a0bb3f2dc788b796a7c313fc0e4e789686d1d04fb3c2ccb7aa974f91c5c47`. To publish, follow the steps below
with `1.3.0` in place of `1.2.0`; after npm serves it, update `CLI_NPM_RELEASE` and the archive entry in
`apps/web/src/config/cli-release.ts` and the root README, then redeploy the web app.

The **published 1.2.0 release** adds `agents install`,
`delegate review`, packaged agent skills, all-provider investigation,
`review --investigate`, keyless agent `context` commands and selectable OpenAI
Responses/Codex API models. It was published on 2026-10-30 and verified as npm's
`latest` release. See [investigation](hosted-investigation.md).

On 2026-10-30, the 1.2.0 build, 90 CLI tests, five release-publisher tests,
the external-install package smoke test and npm publication dry run passed on
Windows. The archive contains 156 files and is 310,783 bytes. Its SHA-256 is
`1c0b5da223be1cb274ee643143da96b8b421cd71975be81eccdc4d82d8d6313e`.
The runtime source is commit `5aac5cdc5d4ddc92b8adb87367e2bd75cc69e74f`;
the archive also includes the updated installation README. This same archive
was published to npm after interactive verification. Anonymous registry metadata,
the `latest` tag, SHA-256 and SHA-512 integrity matched the checked artifact.
A fresh global `npm install -g pullpilot` with an empty cache outside the checkout
passed version/help, agent skills installation, delegated review groups and reads,
and full-project scan preparation, without AI requests.
The same archive passed a fresh isolated installation on Linux/Node 20.20.2:
version, installing all agent skills, delegated review groups and reads, and
full-project scan preparation. Anonymous website downloads matched the checksum.

The last command creates `dist/releases/pullpilot-1.2.0.tgz` and `SHA256SUMS`. The `prepack` hook
rebuilds the engine from source each time. `files` in `packages/cli/package.json`
restricts the archive to the executable, runtime CLI files, engine, README and
license. Build scripts, tests, credentials and server deployment files are not
part of the release. The build fails if a newly reached external package is
undeclared or its dependency range differs from the backend.

The package smoke test packs a real archive, installs it in a temporary
directory outside the checkout with lifecycle scripts disabled, and checks
version/help, delegation, repository rules, ignore handling, provider module
loading and a review using a fake provider. It verifies both scanner workers
actually return findings. It makes no model requests and needs no AI keys;
installing dependencies may contact the npm registry.

The `Standalone CLI package` GitHub Actions workflow runs these checks on
Windows and Linux and uploads each archive as a workflow artifact. Adding that
workflow does not execute it locally or publish a release.

## Share without npm publication

### Website archive alternative

The public setup guide links these assets:

- `https://reviewer.shehzaib.com/downloads/pullpilot/pullpilot-1.2.0.tgz`
- `https://reviewer.shehzaib.com/downloads/pullpilot/SHA256SUMS`

The Nginx downloads location in `deploy/nginx/reviewer.shehzaib.com.conf`
serves only the designated public directory `/var/www/pullpilot-releases/`,
independently of the web image. Install the checked archive and its checksum
there with files readable by Nginx; do not put credentials or private files in
that directory. Verify `nginx -t`, reload, then download both assets anonymously
and check the checksum. Never replace a versioned archive with different bytes.
Existing TLS and proxy settings must be preserved when updating a live config.

The guide also includes commands to build the pinned runtime source and install
the resulting archive. Both paths unlock `agents install` and `delegate review`
without npm publication. Neither path publishes an npm package or a GitLab release.

### GitLab tagged release

The root `.gitlab-ci.yml` runs only for `cli-vX.Y.Z` tags. Its job installs
dependencies without lifecycle scripts, builds the CLI, runs unit, publisher and
external-install smoke checks, packs it, and publishes using `CI_JOB_TOKEN`.
No personal token or AI provider key is needed in CI.

For version 1.1.0, commit and push the release source, then create the matching
tag on that verified commit:

```sh
git tag -a cli-v1.1.0 -m "Pull Pilot CLI 1.1.0"
git push gitlab master
git push gitlab cli-v1.1.0
```

The project needs an available GitLab runner and an enabled package registry.
Track the tag pipeline until it succeeds. The publisher uploads the archive and
checksum file to the generic package registry and adds release asset links.
It checks both files through anonymous downloads before creating the release.
Published bytes and release source commits cannot be replaced by this script;
use a new version if either differs. Matching retries reuse existing uploads.

Release page: `https://gitlab.com/muhammadshehzaib/pull_pilot/-/releases/cli-v1.1.0`.
Direct asset paths are `/aipr-cli-1.1.0.tgz` and `/SHA256SUMS` below that page's
`downloads/` path. Only put the download button on the website after verifying
those URLs without authentication. A queued/failed pipeline is not a published
release. Download the final hosted archive and check its SHA-256 before release
sign-off; CI runs installation smoke checks outside the checkout as well.

To run the publisher locally with an API-scoped token already in the environment,
set `GITLAB_TOKEN`, `CI_PROJECT_ID`, `CI_COMMIT_TAG` and `CI_COMMIT_SHA`, then run
`node packages/cli/scripts/publish-gitlab-release.cjs`. Never put a token in a
command argument, URL, source file or release description. Git push credentials
with repository-only scope are insufficient for release API publication.

### Other distribution locations

Upload the checked archive to a GitHub Release or another distribution location
you control. Users download it and run:

```sh
npm install -g ./aipr-cli-1.1.0.tgz
pullpilot --version
```

They can then install the existing Claude Code or Codex plugin following the
[plugin guide](../plugins/pull-pilot/README.md). Delegated reviews use their
coding agent's model without a separate Pull Pilot provider key. Direct reviews
need their own provider configuration. Neither mode gains the hosted App's
repository context discovery or dashboard rules from this packaging change.

## npm publication process

The package is named `pullpilot`, and the executable is `pullpilot`.
The public registry currently serves 1.3.0. Publishing requires an npm account
with write access to this package and a valid publishing login.

### Publish a checked archive (PowerShell)

Version 1.2.0 is already published and must not be replaced. The commands below
record its release process; use a new version and filename for future releases.

1. Create an npm account at https://www.npmjs.com/signup, verify the email and
   enable two-factor authentication in npm's account settings.
2. Sign in on the publishing machine. Keep credentials and verification codes
   in npm's own login flow, not in this repository or chat:

```powershell
npm.cmd login --registry=https://registry.npmjs.org/
npm.cmd whoami --registry=https://registry.npmjs.org/
```

3. From the repository root, run the checks above, pack the archive, then
   inspect npm's publication preview:

```powershell
npm.cmd publish .\dist\releases\pullpilot-1.2.0.tgz --dry-run --access public --registry=https://registry.npmjs.org/
```

4. Publish the same verified archive. This command is the actual public write:

```powershell
npm.cmd publish .\dist\releases\pullpilot-1.2.0.tgz --access public --registry=https://registry.npmjs.org/
```

Finish npm's authentication/2FA challenge if requested. A successful dry run
does not verify login, name acceptance or publishing permission. Never use
`--force` to replace an existing release; increment the version and repack.
On this publication npm returned HTTP 202 and the CLI exited successfully before
the new version was publicly available. Wait for the version and tag to appear
in anonymous registry reads; do not treat that receipt alone as completion or
upload the same version again while npm is processing it.

5. Confirm the public version, download it from npm and repeat the global
   installation smoke check outside the checkout before changing the website:

```powershell
npm.cmd view pullpilot@1.2.0 name version dist.integrity --registry=https://registry.npmjs.org/
npm.cmd install -g pullpilot
pullpilot.cmd --version
```

Then set `CLI_NPM_RELEASE.version` to `1.2.0` and
`CLI_NPM_RELEASE.agentSkillsAvailable` to `true` in
`apps/web/src/config/cli-release.ts`, and redeploy the web app. This removes the
temporary npm warning while retaining archive and source installation options.
Update the repository and plugin README release notes as well.
The homepage and local setup guide should lead with
`npm install -g pullpilot` (PowerShell: `npm.cmd install -g pullpilot`), linking
https://www.npmjs.com/package/pullpilot in the release documentation. Keep archive
alternatives available in the local guide. Until publication is confirmed, keep
the website's source/archive recommendation visible.

If upgrading a global archive installed under the old `@aipr/cli` package
name, first run `npm.cmd uninstall -g @aipr/cli`, then install `pullpilot`.
Both packages expose the same command, so npm can otherwise report `EEXIST`.

### Later releases

Increment `packages/cli/package.json`, refresh the root lockfile, run the checks,
and publish the newly named archive. The GitLab archive publisher derives its
filename from the current package name; the next GitLab asset will be
`pullpilot-1.2.0.tgz`, not the old `aipr-cli-*` filename. Old release URLs stay
unchanged. Update tag and filename examples above when creating a new release.

After the first manual publication, npm supports GitLab.com shared-runner
trusted publishing using OIDC. Configure it in npm's package settings for this
GitLab namespace/project and `.gitlab-ci.yml` before adding an npm publish job.
The existing GitLab release job uploads archives only; it does not publish to
npm. See https://docs.npmjs.com/trusted-publishers/ for current CLI requirements.

GitLab release publication does not create an npm publication, GitHub Release,
official plugin directory listing or GitHub Marketplace listing. Those are separate release
steps. GitHub Marketplace also requires a deployed App and its own listing
requirements; making a CLI archive does not deploy the service.
