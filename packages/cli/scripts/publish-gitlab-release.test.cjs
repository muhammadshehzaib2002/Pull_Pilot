'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { publish } = require('./publish-gitlab-release.cjs');
const { name, version } = require('../package.json');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-release-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filename = `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`, archive = Buffer.from('fixture archive');
  fs.writeFileSync(path.join(directory, filename), archive);
  fs.writeFileSync(path.join(directory, 'SHA256SUMS'), `${sha256(archive)}  ${filename}\n`);
  const env = { CI_COMMIT_TAG: `cli-v${version}`, CI_COMMIT_SHA: 'a'.repeat(40), CI_PROJECT_ID: '123', CI_JOB_TOKEN: 'fixture-token' };
  const files = new Map(), requests = [];
  let release;
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url, options });
    if (url.includes('/packages/generic/')) {
      if (options.method === 'PUT') { files.set(url, Buffer.from(options.body)); return new Response('{}', { status: 201 }); }
      return files.has(url) ? new Response(files.get(url)) : new Response('{}', { status: 404 });
    }
    if (options.method === 'POST') {
      const body = JSON.parse(options.body);
      release = { ...body, commit: { id: body.ref }, _links: { self: 'https://gitlab.com/example/-/releases/' + body.tag_name } };
      return Response.json(release, { status: 201 });
    }
    return release ? Response.json(release) : new Response('{}', { status: 404 });
  };
  return { directory, filename, archive, env, files, requests, fetchImpl };
}

test('publishes verified public files and retries without duplicate writes', async t => {
  const f = fixture(t);
  const result = await publish(f);
  assert.equal(result.sha256, sha256(f.archive));
  const writes = f.requests.filter(r => r.options.method);
  assert.equal(writes.length, 3);
  assert.ok(writes.every(r => r.options.headers['JOB-TOKEN'] === 'fixture-token' && r.options.redirect === 'error'));
  assert.ok(f.requests.filter(r => !r.options.method).every(r => !r.options.headers));
  const release = JSON.parse(writes.at(-1).options.body);
  assert.equal(release.ref, f.env.CI_COMMIT_SHA);
  assert.deepEqual(release.assets.links.map(link => link.direct_asset_path), [`/${f.filename}`, '/SHA256SUMS']);
  await publish(f);
  assert.equal(f.requests.filter(r => r.options.method).length, 3);
});

test('refuses a mismatched tag or checksum before contacting GitLab', async t => {
  const f = fixture(t);
  await assert.rejects(publish({ ...f, env: { ...f.env, CI_COMMIT_TAG: 'cli-v0.0.0' } }), /tag must match/);
  fs.writeFileSync(path.join(f.directory, f.filename), 'changed archive');
  await assert.rejects(publish(f), /checksum does not match/);
  assert.equal(f.requests.length, 0);
});

test('does not replace existing package bytes', async t => {
  const f = fixture(t);
  f.files.set(`https://gitlab.com/api/v4/projects/123/packages/generic/pullpilot-cli/${version}/${f.filename}`, Buffer.from('previous release'));
  await assert.rejects(publish(f), /bump the version/);
  assert.equal(f.requests.filter(r => r.options.method).length, 0);
});

test('rejects an existing release pinned to another commit', async t => {
  const f = fixture(t);
  await publish(f);
  const count = f.requests.filter(r => r.options.method).length;
  await assert.rejects(publish({ ...f, env: { ...f.env, CI_COMMIT_SHA: 'b'.repeat(40) } }), /different source commit/);
  assert.equal(f.requests.filter(r => r.options.method).length, count);
});

test('does not create a release when anonymous downloads fail', async t => {
  const f = fixture(t);
  const fetchImpl = async (url, options) => {
    if (!options?.method && f.files.has(url)) return new Response('{}', { status: 403 });
    return f.fetchImpl(url, options);
  };
  await assert.rejects(publish({ ...f, fetchImpl }), /Public download.*403/);
  assert.equal(f.requests.filter(r => r.options.method === 'POST').length, 0);
});
