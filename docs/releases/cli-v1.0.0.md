# Pull Pilot CLI 1.0.0 release verification

Published 2026-10-24 from source commit
`3578f2ea2d6089f83430daf581c51928b6e5b8de`, tag `cli-v1.0.0`.

- [Release](https://gitlab.com/muhammadshehzaib/pull_pilot/-/releases/cli-v1.0.0)
- [Archive](https://gitlab.com/muhammadshehzaib/pull_pilot/-/releases/cli-v1.0.0/downloads/aipr-cli-1.0.0.tgz)
- [Checksums](https://gitlab.com/muhammadshehzaib/pull_pilot/-/releases/cli-v1.0.0/downloads/SHA256SUMS)
- [Successful Linux publishing pipeline](https://gitlab.com/muhammadshehzaib/pull_pilot/-/pipelines/2984149802)

The published archive is 189,249 bytes. Its SHA-256 is:

```text
b717e1d861524d9e17f52540a519e07c8c2caebef01b104b7daefa80b3f732f0
```

Both asset URLs returned HTTP 200 without authentication. Downloaded bytes
matched the published checksum. The release API confirmed the pinned source
commit. Use the hosted archive's checksum above; an archive independently built
on another operating system can differ due to source line endings.

## Verification

- 39 CLI unit tests passed locally and in the publishing pipeline.
- Five publisher tests cover checksum and source identity, public download
  verification, reuse of matching releases, and refusal to overwrite bytes.
- Package smoke checks passed outside the source checkout on Windows and in
  Linux CI. The real packaged security workers returned findings; AI calls
  used a fake provider. These checks do not measure model review quality.
- The final published archive was downloaded and installed with npm into an
  isolated global prefix outside the repository on Windows. Version, delegated
  preview, scoped rules, diff selection and ignore handling passed with all
  supported provider-key variables cleared and an empty config directory.
- No npm-registry publication, agent marketplace listing or GitHub Marketplace
  listing is implied by this release. A coding agent still requires its normal
  access for delegated review. Local review limits remain documented in the
  CLI README and website guide.

## Install

Download the archive and checksums, verify the hash, then run from that folder:

```sh
npm install -g ./aipr-cli-1.0.0.tgz
pullpilot --version
```

In PowerShell, use `npm.cmd` if its script execution policy blocks `npm.ps1`.
The installation does not need a backend checkout, database, Redis or build.
