'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {sha}=require('../pr-scale/common.cjs');
const {reserveRuns,requestBound,remainingLock}=require('./resume.cjs');
function fixture(){
 const cohort={mode:'live',providerName:'GEMINI',model:'gemini-2.5-flash',pricing:{models:{'GEMINI:gemini-2.5-flash':{inputPerMillion:.3,outputPerMillion:2.5}}}};
 const result={caseId:'pr-1',variant:'investigation',snapshotSha256:'a'.repeat(64),model:'GEMINI:gemini-2.5-flash',status:'ERROR',reason:'ai-rate-limited',
  usage:[{provider:'GEMINI',model:'gemini-2.5-flash',inputTokens:1000,outputTokens:100,cacheWriteTokens:0}],
  groups:[{status:'COMPLETE',requests:1},{status:'DISPATCH_RESERVED',reservation:5}]};
 return {id:'run-1',cohort,cohortHash:sha(cohort),results:[result]};
}
test('unknown calls keep full-model reservations in addition to reported usage',()=>{
 const run=fixture(),ledger=reserveRuns([run]);
 assert.equal(ledger.evidence[0].uncertainRequestSlots,5);
 assert.equal(ledger.evidence[0].knownTokenBoundUsd,.00055);
 assert.equal(ledger.upperBoundUsd,.00055+5*requestBound('GEMINI:gemini-2.5-flash',run.cohort.pricing));
 assert.equal(run.results[0].reason,'ai-rate-limited');
});
test('missing earlier evidence, duplicate receipts and unknown model bounds stop continuation',()=>{
 const run=fixture();assert.throws(()=>reserveRuns([run,run]),/duplicate/);
 assert.throws(()=>reserveRuns([run,{...run,id:'run-2'}]),/Overlapping/);
 const prior={...run,cohort:{...run.cohort,precedingSpend:{runId:'missing'}}};prior.cohortHash=sha(prior.cohort);
 assert.throws(()=>reserveRuns([prior]),/Missing preceding/);
 assert.throws(()=>requestBound('GEMINI:unknown',run.cohort.pricing),/Cannot bound/);
 run.results[0].groups=[];assert.throws(()=>reserveRuns([run]),/Missing bounded/);
});
test('new batch skips all attempted PRs, including failed and partial reviews',()=>{
 const run=fixture(),lock={schemaVersion:1,cases:[{id:'pr-1'},{id:'pr-2'}],datasetSha256:'old'};
 const next=remainingLock(lock,[run],'GEMINI','gemini-2.5-flash');
 assert.deepEqual(next.cases,[{id:'pr-2'}]);assert.deepEqual(next.excludedAttemptedCaseIds,['pr-1']);
 assert.deepEqual(remainingLock(lock,[run],'GROQ','other').cases,lock.cases);
 const {datasetSha256,...fields}=next;assert.equal(datasetSha256,sha(fields));
});

test('a later ledger binds its preceding receipts to immutable content hashes',()=>{
 const first=fixture(),second=fixture();second.id='run-2';second.results=[];
 second.cohort={...second.cohort,precedingSpend:reserveRuns([first])};second.cohortHash=sha(second.cohort);
 assert.equal(reserveRuns([first,second]).evidence.length,2);
 first.results[0].reason='changed';assert.throws(()=>reserveRuns([first,second]),/evidence changed/);
});
