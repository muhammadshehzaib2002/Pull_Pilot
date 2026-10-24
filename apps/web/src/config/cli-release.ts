/** Pin the website to a verified release; do not point visitors at CI artifacts. */
const version = '1.0.0';
const tag = `cli-v${version}`;
const filename = `aipr-cli-${version}.tgz`;
const releaseUrl = `https://gitlab.com/muhammadshehzaib/pull_pilot/-/releases/${tag}`;

export const CLI_RELEASE = {
  version,
  filename,
  releaseUrl,
  downloadUrl: `${releaseUrl}/downloads/${filename}`,
  checksumUrl: `${releaseUrl}/downloads/SHA256SUMS`,
  sha256: 'b717e1d861524d9e17f52540a519e07c8c2caebef01b104b7daefa80b3f732f0',
} as const;
