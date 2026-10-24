'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { name, version } = require('../package.json');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function publish({ env = process.env, fetchImpl = fetch,
  directory = path.resolve(__dirname, '../../../dist/releases') } = {}) {
  const tag = `cli-v${version}`;
  assert.equal(env.CI_COMMIT_TAG, tag, 'Release tag must match the CLI package version');
  assert.match(env.CI_COMMIT_SHA || '', /^[a-f0-9]{40}$/, 'A pinned source commit is required');
  assert.match(env.CI_PROJECT_ID || '', /^\d+$/, 'A GitLab project ID is required');
  assert.ok(env.CI_JOB_TOKEN || env.GITLAB_TOKEN, 'A CI job token or GitLab API token is required');
  const api = env.CI_API_V4_URL || 'https://gitlab.com/api/v4';
  assert.equal(new URL(api).protocol, 'https:', 'GitLab API must use HTTPS');
  const base = `${api}/projects/${env.CI_PROJECT_ID}`;
  const auth = env.CI_JOB_TOKEN ? { 'JOB-TOKEN': env.CI_JOB_TOKEN } : { 'PRIVATE-TOKEN': env.GITLAB_TOKEN };
  const filename = `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
  const archive = fs.readFileSync(path.join(directory, filename));
  const checksums = fs.readFileSync(path.join(directory, 'SHA256SUMS'));
  assert.equal(checksums.toString('utf8'), `${digest(archive)}  ${filename}\n`, 'Archive checksum does not match SHA256SUMS');

  // Public GETs verify that end users can download without credentials. Do not
  // forward job tokens through package-storage redirects.
  const publicGet = url => fetchImpl(url, { signal: AbortSignal.timeout(30000) });
  const write = async (url, method, body, type) => {
    const response = await fetchImpl(url, { method, headers: { ...auth, 'Content-Type': type },
      body, redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`GitLab ${method} failed with HTTP ${response.status}`);
    return response;
  };
  const releaseUrl = `${base}/releases/${tag}`;
  const previous = await publicGet(releaseUrl);
  let existing;
  if (previous.ok) {
    existing = await previous.json();
    assert.equal(existing.commit?.id, env.CI_COMMIT_SHA, 'Existing release points to a different source commit');
  } else if (previous.status !== 404) throw new Error(`Release lookup failed with HTTP ${previous.status}`);

  const files = [[filename, archive], ['SHA256SUMS', checksums]];
  const links = [];
  for (const [name, bytes] of files) {
    const url = `${base}/packages/generic/pullpilot-cli/${version}/${name}`;
    const prior = await publicGet(url);
    if (prior.ok) {
      assert.equal(digest(Buffer.from(await prior.arrayBuffer())), digest(bytes),
        `Published ${name} differs; bump the version instead of replacing a release`);
    } else if (prior.status === 404 && !existing) {
      await write(url, 'PUT', bytes, 'application/octet-stream');
    } else throw new Error(`Published ${name} unavailable (HTTP ${prior.status}); existing releases are not replaced`);
    const downloaded = await publicGet(url);
    assert.ok(downloaded.ok, `Public download of ${name} failed (HTTP ${downloaded.status})`);
    assert.equal(digest(Buffer.from(await downloaded.arrayBuffer())), digest(bytes), `Downloaded ${name} checksum mismatch`);
    links.push({ name, url, direct_asset_path: `/${name}`, link_type: 'package' });
  }

  if (existing) {
    for (const link of links) assert.ok(existing.assets?.links?.some(saved => saved.name === link.name && saved.url === link.url),
      'Existing release asset links differ; inspect the release instead of overwriting it');
  } else {
    const description = `Standalone Pull Pilot CLI ${version}\n\n` +
      `Download ${filename} and SHA256SUMS below. Requires Git and Node.js 20.19+ on the Node 20 line, or 22.12+.\n\n` +
      '```sh\nnpm install -g ./' + filename + '\npullpilot --version\n```\n\n' +
      'Delegated reviews use Claude Code or Codex with no separate Pull Pilot provider key. Direct cloud reviews require provider configuration. ' +
      'Full-project delegated audits use `pullpilot scan .`: select current files, read each bounded source group with its full-file rules, and let your coding agent report findings and coverage. Scan preparation does not call a model or claim completed review. ' +
      'No database, Redis, backend checkout or install-time build is required.\n\n' +
      'Local reviews do not include hosted context discovery, dashboard rules, whole-file Semgrep, or GitHub comment delivery. ' +
      'Review suggestions require verification. Licensed AGPL-3.0-only; engine TypeScript source and LICENSE are included. ' +
      `The complete source is available from this release tag (${env.CI_COMMIT_SHA}).`;
    await write(`${base}/releases`, 'POST', JSON.stringify({ name: `Pull Pilot CLI ${version}`, tag_name: tag,
      ref: env.CI_COMMIT_SHA, description, assets: { links } }), 'application/json');
  }
  const confirmed = await publicGet(releaseUrl);
  assert.ok(confirmed.ok, `Published release is not publicly readable (HTTP ${confirmed.status})`);
  const result = await confirmed.json();
  assert.equal(result.commit?.id, env.CI_COMMIT_SHA, 'Published source commit mismatch');
  return { tag, version, sha256: digest(archive), url: result._links?.self, files: links };
}

if (require.main === module) publish().then(result => console.log(JSON.stringify(result, null, 2)))
  .catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { publish };
