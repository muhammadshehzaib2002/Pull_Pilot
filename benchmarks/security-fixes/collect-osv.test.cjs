'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixCommits, candidate } = require('./collect-osv.cjs');

const sha = c => c.repeat(40);
const ghsa = over => ({ id: 'GHSA-aaaa-bbbb-cccc', published: '2026-03-01T00:00:00Z', summary: 'Path traversal in x',
  database_specific: { github_reviewed: true, cwe_ids: ['CWE-22'], severity: 'HIGH' }, affected: [{ package: { name: 'x' } }], ...over });

test('fix commits come from FIX references, commit links and GitHub GIT ranges, each counted once', () => {
  const record = { references: [
    { type: 'FIX', url: `https://github.com/o/r/commit/${sha('a')}` },
    { type: 'WEB', url: `https://github.com/o/r/commit/${sha('a').toUpperCase()}` },
    { type: 'FIX', url: `https://github.com/o/r/pull/12/commits/${sha('b')}` },
    { type: 'FIX', url: 'https://github.com/o/r/pull/12' },
    { type: 'ADVISORY', url: `https://github.com/o/r/commit/${sha('c')}` },
  ], affected: [{ ranges: [{ type: 'GIT', repo: 'https://github.com/o/r.git', events: [{ introduced: '0' }, { fixed: sha('a') }] },
    { type: 'GIT', repo: 'https://gitlab.com/o/r', events: [{ fixed: sha('d') }] }] }] };
  assert.deepEqual(fixCommits(record).map(f => f.sha), [sha('a'), sha('b')]);
});

test('keeps reviewed advisories in the window with exactly one fix commit', () => {
  const one = ghsa({ references: [{ type: 'FIX', url: `https://github.com/o/r/commit/${sha('a')}` }] });
  assert.deepEqual(candidate(one, 'npm', '2026-01-01').keep,
    { id: one.id, aliases: [], ecosystem: 'npm', published: one.published, repo: 'o/r', fixSha: sha('a'), packages: ['x'],
      cwes: ['CWE-22'], severity: 'HIGH', summary: 'Path traversal in x' });
  assert.equal(candidate({ ...one, published: '2025-12-31T00:00:00Z' }, 'npm', '2026-01-01').drop, 'before-window');
  assert.equal(candidate({ ...one, withdrawn: '2026-04-01' }, 'npm', '2026-01-01').drop, 'withdrawn');
  assert.equal(candidate({ ...one, database_specific: { github_reviewed: false } }, 'npm', '2026-01-01').drop, 'unreviewed');
  assert.equal(candidate({ ...one, id: 'MAL-2026-1' }, 'npm', '2026-01-01').drop, 'not-advisory');
  assert.equal(candidate(ghsa({ references: [] }), 'npm', '2026-01-01').drop, 'no-github-fix-commit');
  assert.equal(candidate(ghsa({ references: [{ type: 'FIX', url: `https://github.com/o/r/commit/${sha('a')}` },
    { type: 'FIX', url: `https://github.com/o/r/commit/${sha('b')}` }] }), 'npm', '2026-01-01').drop, 'several-fix-commits');
});

test('CVE records from the GIT ecosystem are kept without a GitHub review flag', () => {
  const cve = { id: 'CVE-2026-1', published: '2026-02-02T00:00:00Z', details: 'Heap overflow', affected: [{ ranges: [{ type: 'GIT', repo: 'https://github.com/o/c', events: [{ fixed: sha('e') }] }] }] };
  assert.equal(candidate(cve, 'GIT', '2026-01-01').keep.repo, 'o/c');
});
