'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');const crypto=require('node:crypto');
const {sha,putObject,getObject,read,writeJson}=require('./common.cjs');const {runPaired,mockProvider}=require('./run.cjs');
const backend=file=>require(path.resolve(__dirname,'../../apps/backend/dist',file));
function fixture(t){
 const store=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pullpilot-paired-')));t.after(()=>{assert.equal(path.dirname(store),fs.realpathSync(os.tmpdir()));fs.rmSync(store,{recursive:true,force:true});});
 const content='export const value = 2;',name='app.ts',blobSha=crypto.createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0`+content).digest('hex');
 const diff='diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -1 +1 @@\n-export const value = 1;\n+export const value = 2;\n';
 const snapshot={schemaVersion:1,caseId:'case',repository:'a/b',prNumber:1,language:'TypeScript',baseSha:'a'.repeat(40),headSha:'b'.repeat(40),diff,diffSha256:sha(diff),changedPaths:[name],inventory:[{path:name,blobSha,size:Buffer.byteLength(content),mode:'100644'}],contents:{[name]:content},sourceHashes:{[name]:sha(content)},availability:{treeTruncated:false,missingSourceFiles:0}};
 const snapshotSha256=putObject(store,snapshot);const data={schemaVersion:1,protocolSha256:'p',split:'pilot',target:1,complete:true,cases:[{id:'case',language:'TypeScript',snapshotSha256}]};
 return {store,out:path.join(store,'run'),backend,lock:{...data,datasetSha256:sha(data)}};
}
test('paired mock trials exercise the real investigation loop but are never AI quality evidence',async t=>{
 const f=fixture(t);const result=await runPaired({...f,mode:'mock',maxRequests:6});
 assert.equal(result.qualityEligible,false);assert.equal(result.results.length,2);assert.ok(result.results.every(r=>r.status==='COMPLETE'));
 const candidate=result.results.find(r=>r.variant==='investigation');assert.equal(candidate.groups[0].investigation.requests,2);assert.equal(candidate.groups[0].investigation.toolCalls,1);
 assert.equal(result.requestsChargedUpperBound,3);assert.ok(result.results.every(r=>r.usage.length===0&&r.simulated));
 const count=result.results.length;const resumed=await runPaired({...f,mode:'mock',maxRequests:6});assert.equal(resumed.results.length,count);
});

test('subscription mode requires explicit ChatGPT-only transport and stops on allowance errors',async t=>{
 const f=fixture(t);let calls=0;const provider={analyzeCode:async()=>{calls++;throw Object.assign(Error('buffer'),{reason:'CODEX_ALLOWANCE_BUFFER'});}};
 await assert.rejects(runPaired({...f,mode:'subscription',provider}),/ChatGPT-only/);
 const run=await runPaired({...f,mode:'subscription',providerName:'CODEX_PLAN',model:'gpt-6.1-sol',provider,
  subscription:{authentication:'chatgpt',apiKeyFallback:false}});
 assert.equal(calls,1);assert.equal(run.stopReason,'CODEX_ALLOWANCE_BUFFER');assert.equal(run.status,'PARTIAL');
 assert.equal(run.results.length,1);assert.equal(run.results[0].simulated,false);assert.equal(run.results[0].costUsd,null);
 await assert.rejects(runPaired({...f,out:path.join(f.store,'priced'),mode:'subscription',provider,providerName:'CODEX_PLAN',
  subscription:{authentication:'chatgpt',apiKeyFallback:false},maxUsd:1}),/without API pricing/);
});
test('request reservations stop before another model dispatch and disclose unattempted work',async t=>{
 const f=fixture(t);let calls=0;const provider=mockProvider(backend),wrapped={analyzeCode:async(...args)=>{calls++;return provider.analyzeCode(...args);}};
 const run=await runPaired({...f,provider:wrapped,maxRequests:1});assert.equal(calls,1);assert.equal(run.status,'PARTIAL');assert.equal(run.stopReason,'REQUEST_BUDGET');assert.equal(run.planned.length,2);assert.equal(run.results.length,1);
});
test('a started request is marked unconfirmed on resume and is not automatically repeated',async t=>{
 const f=fixture(t);const planned=await runPaired({...f,mode:'mock',maxRequests:1});
 planned.results[0].status='STARTED';writeJson(path.join(f.out,'run.json'),planned);
 let calls=0;const provider={analyzeCode:async()=>{calls++;throw Error('must not replay');}};
 const resumed=await runPaired({...f,mode:'mock',maxRequests:1,provider});assert.equal(calls,0);assert.equal(resumed.results[0].status,'UNCONFIRMED');
});
test('plan mode calls no provider and changing model/source identity cannot resume a cohort',async t=>{
 const f=fixture(t);let called=false;const provider={analyzeCode:async()=>{called=true;}};
 const run=await runPaired({...f,mode:'plan',provider});assert.equal(run.results.length,0);assert.equal(called,false);
 await assert.rejects(runPaired({...f,mode:'plan',model:'changed'}),/Resume settings/);
 await assert.rejects(runPaired({...f,mode:'live',provider}),/requires explicit/);
 await assert.rejects(runPaired({...f,mode:'live',provider,rates:{models:{}},maxUsd:1}),/Live pricing/);
});

test('explicit continuation never repeats paid receipts and preserves their original cohort',async t=>{
 const f=fixture(t);const priorRun=await runPaired({...f,mode:'mock',maxRequests:6});
 let calls=0;const provider={analyzeCode:async()=>{calls++;throw Error('must not replay');}};
 const run=await runPaired({...f,out:path.join(f.store,'continued'),mode:'mock',maxRequests:6,priorRun,provider});
 assert.equal(calls,0);assert.equal(run.results.length,2);assert.equal(run.cohort.continuationOf.runId,priorRun.id);
 assert.equal(run.results[0].reusedFrom.cohortHash,priorRun.cohortHash);assert.equal(run.qualityEligible,false);
 await assert.rejects(runPaired({...f,out:path.join(f.store,'wrong-model'),mode:'mock',maxRequests:6,priorRun,model:'different'}),/Continuation changes/);
});
test('append-only dataset extension reviews new inputs once and refuses a changed source recipe',async t=>{
 const f=fixture(t),priorRun=await runPaired({...f,mode:'mock',maxRequests:6});
 const snapshot={...getObject(f.store,f.lock.cases[0].snapshotSha256),caseId:'second'};
 const {datasetSha256,...data}=f.lock;data.target=2;data.cases=[...data.cases,{...data.cases[0],id:'second',snapshotSha256:putObject(f.store,snapshot)}];
 const lock={...data,datasetSha256:sha(data)};let calls=0;const mock=mockProvider(backend),provider={analyzeCode:async(...args)=>{calls++;return mock.analyzeCode(...args);}};
 const run=await runPaired({...f,lock,priorRun,provider,mode:'mock',maxRequests:12,out:path.join(f.store,'extended')});
 assert.equal(calls,2);assert.equal(run.results.length,4);assert.equal(run.results.filter(r=>r.reusedFrom).length,2);
 await assert.rejects(runPaired({...f,lock,priorRun,mode:'mock',maxRequests:12,sourceRecipe:'changed',out:path.join(f.store,'bad-extension')}),/extension must preserve/);
});

test('financial reservations stop before dispatch and keep earlier-provider spending visible',async t=>{
 const f=fixture(t);let calls=0;
 const rates={source:'https://example.invalid/rates',asOf:'2026-10-25',models:{'GEMINI:flash':{inputPerMillion:1,outputPerMillion:1}}};
 const run=await runPaired({...f,mode:'live',providerName:'GEMINI',model:'flash',provider:{analyzeCode:async()=>{calls++;}},
  rates,maxUsd:.1,maxRequestSpendUsd:.2,precedingSpend:{upperBoundUsd:4.9,approvedTotalUsd:5}});
 assert.equal(calls,0);assert.equal(run.stopReason,'SPEND_RESERVATION');assert.equal(run.requestsChargedUpperBound,0);
 assert.equal(run.results[0].groups.length,0);assert.equal(run.results[0].spendUpperBoundUsd,0);assert.equal(run.qualityEligible,false);
 assert.equal(run.cohort.precedingSpend.upperBoundUsd,4.9);
});
