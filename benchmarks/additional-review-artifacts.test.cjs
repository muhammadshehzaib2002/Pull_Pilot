'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {score,corpusHash}=require('./lib.cjs');
const read=file=>JSON.parse(fs.readFileSync(path.join(__dirname,file),'utf8'));
const prefix='evaluations/additional-review-20261028/';
test('published additional-search evidence reproduces scores without hiding duplicate noise or the null improvement',()=>{
 const corpus=read('corpora/multi-defect-expanded-20261028.json'),comparison=read(prefix+'comparison.json'),plan=read('evaluations/additional-review-20261028-plan.json');
 assert.equal(comparison.corpusSha256,corpusHash(corpus));assert.equal(plan.corpusSha256,comparison.corpusSha256);
 assert.equal(comparison.sessions,40);assert.equal(plan.maxSessions,44);
 for(const variant of ['baseline','additional']){
  const run=read(prefix+variant+'-run.json'),labels=read(prefix+variant+'-labels.json');
  const actual=score(run,corpus,labels),saved=read(prefix+variant+'-report.json');
  assert.deepEqual(actual,saved);assert.equal(actual.overall.detectedBugs,10);
  assert.equal(actual.overall.duplicateComments,1);assert.equal(actual.overall.cleanWithFalseComments,0);
  assert.equal(actual.overall.costUsd,null);assert.equal(run.results.length,10);
  for(const row of run.results)for(const finding of row.findings)for(const ref of finding.evidence?.references??[])assert.equal(Object.hasOwn(ref,'text'),false);
 }
 assert.equal(comparison.variants.additional.additionalCandidates,0);
 const replay=read(prefix+'offline-replay.json');assert.equal(replay.trials,20);assert.equal(replay.modelRequests,0);
 assert.equal(replay.liveImplementationSha256,comparison.implementationSha256);
});
test('curated comparison files contain no raw allowance snapshots or authentication values',()=>{
 const forbidden=new Set(['allowance','primary','secondary','resetsAt','authToken','accessToken','apiKey']);
 function inspect(value){if(!value||typeof value!=='object')return;for(const [key,item]of Object.entries(value)){assert.ok(!forbidden.has(key));inspect(item);}}
 for(const file of fs.readdirSync(path.join(__dirname,prefix)).filter(file=>file.endsWith('.json')))inspect(read(prefix+file));
});
