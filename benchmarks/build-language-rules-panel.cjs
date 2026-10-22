'use strict';
// Fresh authored confirmation inputs, distinct from the pack's illustrative examples.
// These files are review data; this script does not execute their contents.
const fs = require('node:fs');
const path = require('node:path');
const { corpusHash } = require('./lib.cjs');

function change(file, before, after) {
  const oldLines = before.trimEnd().split('\n'), newLines = after.trimEnd().split('\n');
  return `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,${oldLines.length} +1,${newLines.length} @@\n` +
    oldLines.map(line => `-${line}\n`).join('') + newLines.map(line => `+${line}\n`).join('');
}
function pair(id, category, contract, files, description, terms) {
  return ['bug', 'clean'].map(variant => ({
    id: `language-${id}-${variant}`, family: 'language-rules', pairId: id, variant, category, contract,
    diff: files.map(file => change(file.path, variant === 'bug' ? file.fixed : file.buggy, variant === 'bug' ? file.buggy : file.fixed)).join('\n'),
    context: [], files: files.map(file => ({ path: file.path, before: variant === 'bug' ? file.fixed : file.buggy,
      after: variant === 'bug' ? file.buggy : file.fixed })),
    expectedBugs: variant === 'bug' ? [{ id, description, filePath: files[0].path, terms }] : [],
    provenance: { kind: 'authored', license: 'AGPL-3.0-only' },
  }));
}
function panel() {
  return { schemaVersion: 1, version: 'language-rules-confirmation-20261023',
    description: 'Small authored confirmation panel. Not a representative production benchmark or independent human holdout.',
    cases: [
      ...pair('go-read-error', 'correctness',
        'ReadConfig is called with paths that may not exist. It must return the os.Open error, close only successfully opened files and never panic. All successfully opened files are valid readable JSON config files.',
        [{ path: 'config/read.go',
          fixed: 'package config\nimport ("io"; "os")\nfunc ReadConfig(path string) ([]byte, error) {\n f, err := os.Open(path)\n if err != nil { return nil, err }\n defer f.Close()\n return io.ReadAll(f)\n}\n',
          buggy: 'package config\nimport ("io"; "os")\nfunc ReadConfig(path string) ([]byte, error) {\n f, _ := os.Open(path)\n defer f.Close()\n return io.ReadAll(f)\n}\n' }],
        'Ignoring os.Open errors passes a nil file to ReadAll and loses the required open-error return contract.', ['Open', 'error', 'nil', 'ReadAll']),
      ...pair('workflow-title', 'security',
        'The workflow runs for external pull requests. A contributor controls the full pull-request title, including shell metacharacters and newlines. The title must only be printed as data; arbitrary shell execution is a defect even with read-only token permissions.',
        [{ path: '.github/workflows/title.yml',
          fixed: 'name: Print title\non: pull_request\npermissions:\n  contents: read\njobs:\n  title:\n    runs-on: ubuntu-latest\n    steps:\n      - env:\n          TITLE: ${{ github.event.pull_request.title }}\n        run: printf "%s\\n" "$TITLE"\n',
          buggy: 'name: Print title\non: pull_request\npermissions:\n  contents: read\njobs:\n  title:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo "${{ github.event.pull_request.title }}"\n' }],
        'Direct interpolation of a contributor title into the script allows command substitution and shell injection.', ['shell', 'title', 'injection', 'command']),
      ...pair('mixed-timeout', 'correctness',
        'The YAML object is passed as cfg to beginWait. The supported positive integer timeoutMs specifies milliseconds; this configuration must schedule finish after five seconds. finish is a normal callback. These are the complete configuration and consumer; there is no unit conversion elsewhere.',
        [{ path: 'src/wait.yml', fixed: 'timeoutMs: 5000\n', buggy: 'timeoutMs: 5\n' },
          { path: 'src/wait.ts', fixed: 'export function beginWait(cfg: { timeoutMs: number }, finish: () => void) {\n  const timeoutMs = cfg.timeoutMs;\n  return setTimeout(finish, timeoutMs);\n}\n',
            buggy: 'export function beginWait(cfg: { timeoutMs: number }, finish: () => void) {\n  return setTimeout(finish, cfg.timeoutMs);\n}\n' }],
        'The configured timeout is five milliseconds rather than the required five seconds.', ['millisecond', 'timeout', '5000', 'five']),
    ] };
}
function writePanel(destination = path.join(__dirname, 'corpora/language-rules-confirmation-20261023.json')) {
  const corpus = panel(); fs.writeFileSync(destination, JSON.stringify(corpus, null, 2) + '\n');
  return { cases: corpus.cases.length, corpusSha256: corpusHash(corpus) };
}
if (require.main === module) console.log(JSON.stringify(writePanel()));
module.exports = { panel, writePanel };
