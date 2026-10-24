# Build and distribute the standalone CLI

The CLI package ships a compiled subset of the backend review engine, its
TypeScript source, the AGPL license and the bounded scanner worker modules.
Runtime dependencies are ordinary registry packages. No backend checkout,
database, Redis or install-time compilation is needed by the person installing
the archive. The existing backend remains the engine's source of truth.

## Prepare an archive

From the repository root:

```sh
npm ci --ignore-scripts
npm run cli:build
npm run cli:test
npm run cli:package:test
npm run cli:pack
```

`pullpilot@1.1.1` was published to the public npm registry on 2026-10-24.
Anonymous metadata and tarball downloads, the `latest` tag, archive integrity,
and a fresh global installation outside the checkout were verified. Version/help,
delegated file selection and full-project scan groups passed using the registry
installation, without AI requests. The tarball SHA-256 is
`7ed5a3356ef964a493657345539dd95c87cf4740c716d97e92fe6e447a427070`.
The website features copyable `npm install -g pullpilot` commands. Archive
downloads and source builds are documented here for maintainers rather than
offered in the website setup flow. This source update still needs the
normal frontend deployment before it appears on the production website.

The current **unpublished 1.2.0 candidate** adds all-provider investigation,
`review --investigate`, keyless agent `context` commands and selectable OpenAI
Responses/Codex API models. npm 1.1.1 remains the verified public release until
the candidate is separately published and verified. See [investigation](hosted-investigation.md).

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

## Publish to npm when ready

The package is now named `pullpilot`, and the executable remains `pullpilot`.
The old `@aipr/cli` name required ownership of an unverified npm organization.
The public registry returned 404 for `pullpilot` during preparation; that is
not a reservation or a guarantee npm will accept the first publication.

### Publish the current candidate (PowerShell)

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

5. Confirm the public version, download it from npm and repeat the global
   installation smoke check outside the checkout before changing the website:

```powershell
npm.cmd view pullpilot@1.2.0 name version dist.integrity --registry=https://registry.npmjs.org/
npm.cmd install -g pullpilot
pullpilot.cmd --version
```

Then update the homepage and local setup guide to lead with
`npm install -g pullpilot` (PowerShell: `npm.cmd install -g pullpilot`), linking
https://www.npmjs.com/package/pullpilot in the release documentation. Keep archive
alternatives in maintainer documentation. Until publication is confirmed, keep the live installation
instructions pointing at the working archive.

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
