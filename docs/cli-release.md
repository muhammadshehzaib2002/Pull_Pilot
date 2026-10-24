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

The last command creates `dist/releases/aipr-cli-1.1.0.tgz` and `SHA256SUMS`. The `prepack` hook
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

The manifest retains the existing package name, `@aipr/cli`; publishing needs
an npm account authorized for the `@aipr` scope. Scope ownership and name
availability have not been established by these local checks. Choose an owned
scope before publication if needed, and update the lockfile and installation
instructions to match. Keep the `pullpilot` executable name.

From `packages/cli`, inspect `npm pack --dry-run`, then publish the verified
archive with public access after authenticating with npm. Once published,
users can install `@aipr/cli` by name. Update documentation with the actual
published version and release URL; do not describe an unpublished package as
available on the registry.

GitLab release publication does not create an npm publication, GitHub Release,
official plugin directory listing or GitHub Marketplace listing. Those are separate release
steps. GitHub Marketplace also requires a deployed App and its own listing
requirements; making a CLI archive does not deploy the service.
