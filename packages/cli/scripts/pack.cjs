'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');

function npmCli() {
  const candidates = [process.env.npm_execpath,
    path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js')];
  const found = candidates.find(file => file && fs.existsSync(file));
  if (!found) throw new Error('Run this command through npm run cli:pack or npm run cli:package:test.');
  return found;
}

function pack(destination) {
  fs.mkdirSync(destination, { recursive: true });
  const output = execFileSync(process.execPath, [npmCli(), 'pack', '--json', '--pack-destination', destination], {
    cwd: path.resolve(__dirname, '..'), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  });
  // Keep build diagnostics on stderr so stdout remains npm's JSON receipt.
  const [receipt] = JSON.parse(output);
  return { ...receipt, archive: path.join(destination, receipt.filename) };
}

if (require.main === module) {
  const result = pack(path.resolve(__dirname, '../../../dist/releases'));
  const sha256 = createHash('sha256').update(fs.readFileSync(result.archive)).digest('hex');
  fs.writeFileSync(path.join(path.dirname(result.archive), 'SHA256SUMS'), `${sha256}  ${result.filename}\n`);
  console.log(`Created ${result.archive} (${result.size} bytes; ${result.files.length} files)`);
  console.log(`SHA-256: ${sha256}`);
}
module.exports = { pack, npmCli };
