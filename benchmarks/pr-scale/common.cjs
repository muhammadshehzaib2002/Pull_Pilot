'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { sha } = require('../lib.cjs');
const { writeJson } = require('../artifact-store.cjs');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const safeRepo = value => typeof value === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value) && !value.split('/').some(p => p === '.' || p === '..');
const safePath = value => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\\\x00-\x1f\x7f:]/.test(value)
  && !value.startsWith('/') && value.split('/').every(p => p && p !== '.' && p !== '..');
const exactSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const sensitive = value => value.split('/').some(p => /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|credentials(?:\..*)?|secrets?(?:\..*)?|id_(?:rsa|ed25519))$/i.test(p) || /\.(?:pem|key|p12|pfx)$/i.test(p));
const excluded = value => sensitive(value) || value.split('/').some(p => p.startsWith('.') || ['node_modules','vendor','dist','build','target','coverage','__pycache__'].includes(p));
const extensions = { Python:['.py','.pyi'], JavaScript:['.js','.jsx','.mjs','.cjs'], TypeScript:['.ts','.tsx','.mts','.cts'], Java:['.java'], Go:['.go'], 'C#':['.cs'], 'C++':['.cpp','.cc','.cxx','.hpp','.hxx','.h'], PHP:['.php','.phtml'], Kotlin:['.kt','.kts'], Rust:['.rs'], Ruby:['.rb','.rake'], Swift:['.swift'] };
const sourceLanguage = name => Object.entries(extensions).find(([, suffixes]) => suffixes.includes(path.posix.extname(name)))?.[0] ?? null;
function validateProtocol(value) {
  if (value.schemaVersion !== 1 || typeof value.seed !== 'string' || !Number.isFinite(Date.parse(value.cutoff)) || value.maxRepositoryShare !== .2) throw new Error('Invalid collection protocol');
  const repos = new Set(), names = new Set();
  let pilot = 0, test = 0;
  for (const lang of value.languages) {
    if (!extensions[lang.name] || names.has(lang.name)) throw new Error('Unknown or duplicate language'); names.add(lang.name);
    for (const key of ['pilotTarget','testTarget']) if (!Number.isSafeInteger(lang[key]) || lang[key] < 1) throw new Error('Invalid language quota');
    if (lang.testRepositories.length < 5) throw new Error('Test languages require at least five repositories');
    for (const repo of [...lang.pilotRepositories,...lang.testRepositories]) {
      if (!safeRepo(repo) || repos.has(repo.toLowerCase())) throw new Error('Repository pools must be valid and disjoint'); repos.add(repo.toLowerCase());
    }
    pilot += lang.pilotTarget; test += lang.testTarget;
  }
  if (pilot !== value.pilotTarget || test !== value.testTarget) throw new Error('Quota totals do not match');
  return value;
}
function putObject(store, value) {
  const hash = sha(value); const directory = path.join(store,'objects'); fs.mkdirSync(directory,{recursive:true});
  const filename = path.join(directory,hash+'.json');
  if (fs.existsSync(filename)) { if (sha(read(filename)) !== hash) throw new Error('Corrupt existing object'); }
  else fs.writeFileSync(filename,JSON.stringify(value)+'\n',{flag:'wx'});
  return hash;
}
function getObject(store, hash) {
  if (!/^[a-f0-9]{64}$/.test(hash ?? '')) throw new Error('Invalid object hash');
  const value = read(path.join(store,'objects',hash+'.json'));
  if (sha(value) !== hash) throw new Error('Snapshot hash mismatch'); return value;
}
function cliArgs(argv, allowed) {
  const result = {};
  for(let i=0;i<argv.length;i+=2) {
    const key=argv[i]?.replace(/^--/,'');
    if(!argv[i]?.startsWith('--') || !allowed.includes(key) || !argv[i+1] || result[key]!==undefined) throw new Error('Expected supported --option value pairs');
    result[key]=argv[i+1];
  }
  return result;
}
module.exports = { read, sha, writeJson, safeRepo, safePath, exactSha, sensitive, excluded, sourceLanguage, validateProtocol, putObject, getObject, cliArgs };
