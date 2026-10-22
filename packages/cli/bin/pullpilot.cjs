#!/usr/bin/env node
'use strict';

const { main } = require('../lib/main.cjs');

main(process.argv.slice(2), {
  env: process.env, cwd: process.cwd(), stdin: process.stdin, stdout: process.stdout, stderr: process.stderr,
}).then(code => { process.exitCode = code; });
