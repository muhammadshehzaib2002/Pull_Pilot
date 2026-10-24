/** Pin the website to a verified release; do not point visitors at CI artifacts. */
const version = '1.1.0';
const tag = `cli-v${version}`;
const filename = `aipr-cli-${version}.tgz`;
const releaseUrl = `https://gitlab.com/muhammadshehzaib/pull_pilot/-/releases/${tag}`;

export const CLI_RELEASE = {
  version,
  filename,
  releaseUrl,
  downloadUrl: `${releaseUrl}/downloads/${filename}`,
  checksumUrl: `${releaseUrl}/downloads/SHA256SUMS`,
  sha256: '1559c01773b9f51a996cd9d6f43e23ce554fef6f62deefa34358722c020e9330',
} as const;
