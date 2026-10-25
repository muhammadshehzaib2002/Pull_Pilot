'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {sourceInput,validateDecisions,loadInputs,adjudicate,reportEvaluation,markdown}=require('./adjudicate.cjs');
const {read,sha,putObject,writeJson}=require('../pr-scale/common.cjs');
const backend=file=>require(path.resolve(__dirname,'../../apps/backend/dist',file));
const split=backend('services/diff-filter.service.js').DiffFilterService.splitDiffByFile;
const line='export const value = 2;',finding={filePath:'app.ts',lineNumber:1,issue:'Example defect',suggestion:'Example fix',agentType:'CORRECTNESS',priority:'HIGH'};
const decision={findingId:'f0',verdict:'SUPPORTED',duplicateOf:null,matchedReferenceIds:['r0'],rationale:'Example supported trigger and changed consequence.',evidence:[{path:'app.ts',side:'after',lineNumber:1,text:line}]};
function fixture(t){
 const store=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pullpilot-adjudication-test-')));t.after(()=>{assert.equal(path.dirname(store),fs.realpathSync(os.tmpdir()));fs.rmSync(store,{recursive:true,force:true});});
 const content=line+'\n',diff='diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -1 +1 @@\n-export const value = 1;\n+'+line+'\n';
 const snapshot={schemaVersion:1,caseId:'case',repository:'a/b',headSha:'b'.repeat(40),baseSha:'a'.repeat(40),language:'TypeScript',diff,diffSha256:sha(diff),changedPaths:['app.ts'],
  inventory:[{path:'app.ts',blobSha:crypto.createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0`+content).digest('hex'),mode:'100644',size:Buffer.byteLength(content)}],contents:{'app.ts':content},sourceHashes:{'app.ts':sha(content)},availability:{treeTruncated:false,missingSourceFiles:0}};
 const snapshotSha256=putObject(store,snapshot),upstream={sha256:'dataset'},fields={upstream,comparisonRecipe:'merge-base-v1',cases:[{id:'case',snapshotSha256}]},lock={...fields,datasetSha256:sha(fields)};
 const reference={path:'app.ts',text:'REFERENCE_ONLY_FOR_JUDGE',side:'right',start_line:1,end_line:1};
 const result={caseId:'case',status:'COMPLETE',snapshotSha256,findings:[finding],groups:[],usage:[]};
 const cohort={workflow:'CODEX_PLAN_DELEGATED_FIXED_CONTEXT',authentication:'chatgpt',apiKeyFallback:false,datasetSha256:lock.datasetSha256,model:'gpt-6.1-sol'};
 const run={id:'review',cohort,cohortHash:sha(cohort),status:'PARTIAL',planned:[{caseId:'case',snapshotSha256}],results:[result]};
 const packet={runId:run.id,cohortHash:run.cohortHash,trials:[{caseId:'case',status:'COMPLETE',findings:[finding],referenceComments:[reference]}]};
 writeJson(path.join(store,'lock.json'),lock);writeJson(path.join(store,'dataset.json'),{upstream,instances:[{id:'case',referenceComments:[reference]}]});
 const runFile=path.join(store,'review.json'),packetFile=path.join(store,'packet.json');writeJson(runFile,run);writeJson(packetFile,packet);
 const auth=async()=>({cliVersion:'test',authentication:'chatgpt',apiKeyFallback:false}),limits=async()=>({exhausted:false,privateQuota:'DO_NOT_PUBLISH'});
 return {store,snapshot,result,reference,run,runFile,packetFile,backend,auth,limits};
}
test('evaluation decisions require exhaustive IDs, exact source evidence, and valid semantic-match identifiers',t=>{
 const {snapshot,result,reference}=fixture(t),{input,evidence}=sourceInput(snapshot,result,[reference],split);
 assert.deepEqual(validateDecisions({schemaVersion:1,decisions:[decision]},input,evidence),[decision]);
 assert.throws(()=>validateDecisions({schemaVersion:1,decisions:[]},input,evidence),/Incomplete/);
 for(const changed of [{findingId:'fake'},{matchedReferenceIds:['fake']},{evidence:[]},{evidence:[{...decision.evidence[0],lineNumber:2}]},{evidence:[{...decision.evidence[0],text:'invented'}]},{verdict:'INCORRECT'}]){
  assert.throws(()=>validateDecisions({schemaVersion:1,decisions:[{...decision,...changed}]},input,evidence));
 }
 assert.doesNotThrow(()=>validateDecisions({schemaVersion:1,decisions:[{...decision,verdict:'UNVERIFIABLE',matchedReferenceIds:[],evidence:[]}]},input,evidence));
});
test('duplicate decisions cannot form cycles or inflate matches using unsupported findings',t=>{
 const {snapshot,result,reference}=fixture(t),{input,evidence}=sourceInput(snapshot,{...result,findings:[finding,finding]},[reference],split);
 const duplicate={...decision,findingId:'f1',duplicateOf:'f0'};
 assert.doesNotThrow(()=>validateDecisions({schemaVersion:1,decisions:[decision,duplicate]},input,evidence));
 assert.throws(()=>validateDecisions({schemaVersion:1,decisions:[{...decision,duplicateOf:'f1'},duplicate]},input,evidence),/duplicate/);
 assert.throws(()=>validateDecisions({schemaVersion:1,decisions:[{...decision,verdict:'UNVERIFIABLE',matchedReferenceIds:[],evidence:[]},duplicate]},input,evidence),/duplicate/);
});
test('evaluation verifies packet provenance and fails before inference for swapped references',t=>{
 const f=fixture(t);assert.equal(loadInputs(f.store,f.runFile,f.packetFile).run.id,'review');
 const p=read(f.packetFile);p.trials[0].referenceComments[0].text='tampered';writeJson(f.packetFile,p);
 assert.throws(()=>loadInputs(f.store,f.runFile,f.packetFile),/packet changed/);
});
test('Codex-plan judging keeps reference-assisted evaluation separate, checkpoints once, and hides private inputs in public reports',async t=>{
 const f=fixture(t);let calls=0;const execute=async(_binary,args,{input,cwd})=>{calls++;assert.ok(input.includes('REFERENCE_ONLY_FOR_JUDGE'));assert.ok(args.includes('--ignore-rules'));assert.ok(args.includes('features.shell_tool=false'));assert.deepEqual(fs.readdirSync(cwd),['output-schema.json']);
  return {exitCode:0,stderr:'',stdout:[{type:'item.completed',item:{type:'agent_message',text:JSON.stringify({schemaVersion:1,decisions:[decision]})}},{type:'turn.completed',usage:{input_tokens:100,output_tokens:20}}].map(v=>JSON.stringify(v)).join('\n')};};
 const opts={...f,out:path.join(f.store,'evaluation'),mode:'live',execute,binary:'codex'};
 const before=sha(read(f.runFile));const evaluation=await adjudicate(opts);assert.equal(evaluation.status,'FINISHED');assert.equal(sha(read(f.runFile)),before);
 await adjudicate(opts);assert.equal(calls,1);assert.equal(evaluation.sessionsStarted,1);
 const report=reportEvaluation(evaluation,f.run);assert.equal(report.supported,1);assert.equal(report.supportedWithReferenceMatch,1);assert.equal(report.matchedReferenceComments,1);assert.equal(report.precision,null);assert.equal(report.independentJudge,false);
 const published=JSON.stringify(report)+markdown(report);assert.equal(published.includes('REFERENCE_ONLY_FOR_JUDGE'),false);assert.equal(published.includes('DO_NOT_PUBLISH'),false);assert.equal(published.includes(line),false);
});
test('quota stops before judging, while interrupted or failed judging is never replayed',async t=>{
 const f=fixture(t);let calls=0;const opts={...f,out:path.join(f.store,'evaluation'),mode:'live',execute:async()=>{calls++;return {exitCode:1,expired:true,stdout:'',stderr:''};},binary:'codex'};
 const failed=await adjudicate(opts);assert.equal(failed.results[0].reason,'CODEX_TIMEOUT_UNCONFIRMED');await adjudicate(opts);assert.equal(calls,1);
 const r=reportEvaluation(failed,f.run);assert.equal(r.notEvaluated,1);assert.equal(r.unconfirmedSessions,1);assert.equal(r.supported,0);
 const stopped=await adjudicate({...opts,out:path.join(f.store,'quota'),limits:async()=>({exhausted:true})});assert.equal(stopped.stopReason,'CODEX_PLAN_LIMIT');assert.equal(stopped.sessionsStarted,0);assert.equal(calls,1);
 const interrupted=read(path.join(opts.out,'adjudication-run.json'));interrupted.results[0].status='STARTED';writeJson(path.join(opts.out,'adjudication-run.json'),interrupted);
 const resumed=await adjudicate(opts);assert.equal(resumed.results[0].status,'UNCONFIRMED');assert.equal(calls,1);
});
test('planning candidate adjudication invokes no login, limit, or model operations',async t=>{
 const f=fixture(t),forbidden=async()=>{throw Error('Unexpected operation');};const result=await adjudicate({...f,out:path.join(f.store,'plan'),auth:forbidden,limits:forbidden,execute:forbidden});
 assert.equal(result.status,'PLANNED_ONLY');assert.equal(result.planned.length,1);assert.equal(result.sessionsStarted,0);
});
