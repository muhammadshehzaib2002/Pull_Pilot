'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {subscriptionEnv,execArgs,parseEvents,preflight}=require('./codex-client.cjs');
const {runCodex,summary,inheritRun}=require('./codex.cjs');
const {sha,putObject,writeJson,read}=require('../pr-scale/common.cjs');
const stream=(...events)=>events.map(e=>JSON.stringify(e)).join('\n');
test('Codex child environment excludes all API/provider credentials and inherited routing overrides',()=>{
 const env=subscriptionEnv({Path:'bin',USERPROFILE:'user',CODEX_HOME:'auth-directory',OPENAI_API_KEY:'secret',CODEX_API_KEY:'secret',GEMINI_API_KEY:'secret',OPENAI_BASE_URL:'bad',CODEX_ACCESS_TOKEN:'secret',CUSTOM_SECRET:'secret'});
 assert.deepEqual(env,{Path:'bin',USERPROFILE:'user',CODEX_HOME:'auth-directory'});
 const args=execArgs({model:'gpt-6.1-sol',schema:'schema.json'});
 for(const setting of ['forced_login_method="chatgpt"','model_provider="openai"','features.shell_tool=false','features.apps=false','features.plugins=false','web_search="disabled"','permissions.benchmark.network.enabled=false'])assert.ok(args.includes(setting));
 assert.ok(args.includes('--ignore-user-config'));assert.ok(args.includes('--ignore-rules'));assert.equal(args.includes('--dangerously-bypass-approvals-and-sandbox'),false);
});
test('preflight rejects API-key authentication without exposing login output',async()=>{
 const call=auth=>async(_binary,args)=>({exitCode:0,stdout:args[0]==='--version'?'codex-cli 0.164.0':auth,stderr:''});
 assert.equal((await preflight('codex',call('Logged in using ChatGPT'))).authentication,'chatgpt');
 await assert.rejects(preflight('codex',call('Logged in using an API key: secret')),e=>e.reason==='CODEX_CHATGPT_LOGIN_REQUIRED'&&!e.message.includes('secret'));
});
test('only complete JSON sessions with metered usage become review responses',()=>{
 const complete={type:'turn.completed',usage:{input_tokens:20,output_tokens:10,cached_input_tokens:0}},message={type:'item.completed',item:{type:'agent_message',text:'{"schemaVersion":2,"findings":[]}'}};
 const value=parseEvents({exitCode:0,stdout:stream(message,complete)},'model');assert.equal(value.usage[0].inputTokens,20);assert.deepEqual(value.raw.findings,[]);
 assert.throws(()=>parseEvents({exitCode:1,stdout:stream({type:'error',message:'usage limit reached'}),stderr:''},'model'),e=>e.reason==='CODEX_PLAN_LIMIT');
 assert.throws(()=>parseEvents({exitCode:0,stdout:stream(message)},'model'),e=>e.reason==='CODEX_REQUEST_FAILED');
 assert.throws(()=>parseEvents({exitCode:0,stdout:stream({type:'item.started',item:{type:'command_execution'}},message,complete)},'model'),e=>e.reason==='CODEX_UNEXPECTED_TOOL_ACTIVITY');
 const unsupported={type:'turn.failed',error:{message:'{"status":400,"error":{"message":"The m model is not supported when using Codex with a ChatGPT account.","code":"model_not_found"}}'}};
 assert.throws(()=>parseEvents({exitCode:1,stdout:stream({type:'item.completed',item:{type:'error',message:'Model metadata for `m` not found.'}},unsupported),stderr:''},'model'),e=>e.reason==='CODEX_MODEL_UNAVAILABLE');
 assert.doesNotThrow(()=>parseEvents({exitCode:0,stdout:stream({type:'item.completed',item:{type:'error',message:'notice'}},message,complete)},'model'));
});
function fixture(t){
 const store=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pullpilot-codex-test-')));t.after(()=>{assert.equal(path.dirname(store),fs.realpathSync(os.tmpdir()));fs.rmSync(store,{recursive:true,force:true});});
 const content='export const value = 2;\n',name='app.ts',blobSha=crypto.createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0`+content).digest('hex');
 const diff='diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -1 +1 @@\n-export const value = 1;\n+export const value = 2;\n';
 const snapshot={schemaVersion:1,caseId:'case',repository:'a/b',headSha:'b'.repeat(40),baseSha:'a'.repeat(40),language:'TypeScript',diff,diffSha256:sha(diff),changedPaths:[name],inventory:[{path:name,blobSha,size:Buffer.byteLength(content),mode:'100644'}],contents:{[name]:content},sourceHashes:{[name]:sha(content)},availability:{treeTruncated:false,missingSourceFiles:0}};
 const snapshotSha256=putObject(store,snapshot),upstream={sha256:'upstream'},instance={id:'case',repository:'a/b',language:'TypeScript',headSha:snapshot.headSha,baseSha:snapshot.baseSha,referenceComments:[{note:'HIDDEN_BENCHMARK_ANSWER'}]};
 const fields={schemaVersion:1,split:'external-public-benchmark',upstream,comparisonRecipe:'merge-base-v1',cases:[{id:'case',snapshotSha256,language:'TypeScript'}]};
 writeJson(path.join(store,'lock.json'),{...fields,datasetSha256:sha(fields)});writeJson(path.join(store,'dataset.json'),{upstream,instances:[instance]});
 writeJson(path.join(store,'preparation.json'),{summary:{frozen:1},cases:[{id:'case',status:'FROZEN'}]});
 const backend=file=>require(path.resolve(__dirname,'../../apps/backend/dist',file)),auth=async()=>({cliVersion:'test',authentication:'chatgpt',apiKeyFallback:false});
 const limits=async()=>({observedAt:'2026-10-25T00:00:00Z',primary:{usedPercent:10,windowMinutes:300,resetsAt:null},secondary:null,exhausted:false});
 return {store,snapshot,instance,fields,backend,auth,limits};
}
test('delegated run uses production rules without reference leakage and never repeats a failed session',async t=>{
 const {store,backend,auth,limits}=fixture(t);let calls=0;
 const execute=async(_binary,_args,{input,cwd})=>{calls++;assert.equal(input.includes('HIDDEN_BENCHMARK_ANSWER'),false);assert.ok(input.includes('software security and correctness reviewer'));assert.deepEqual(fs.readdirSync(cwd),['output-schema.json']);return {exitCode:1,stdout:stream({type:'error',message:'usage limit reached'}),stderr:''};};
 const opts={store,out:path.join(store,'run'),model:'gpt-6.1-sol',mode:'live',backend,execute,auth,limits};
 const first=await runCodex(opts);assert.equal(first.stopReason,'CODEX_PLAN_LIMIT');assert.equal(first.completedPRs,0);assert.equal(first.apiKeyFallback,false);
 await runCodex(opts);assert.equal(calls,1);assert.equal(read(path.join(opts.out,'codex-run.json')).results[0].status,'ERROR');
});

test('a session-budget stop before dispatch remains pending rather than an attempted review',()=>{
 const run={id:'run',cohortHash:'hash',cohort:{model:'model'},status:'PARTIAL',stopReason:'CODEX_SESSION_BUDGET',planned:[{caseId:'case'}],sessionsStarted:0,
  results:[{caseId:'case',status:'ERROR',reason:'CODEX_SESSION_BUDGET',groups:[],findings:[],usage:[]}]};
 const value=summary({instances:[{id:'case'}]},{summary:{frozen:1},cases:[{id:'case',status:'FROZEN'}]},run);
 assert.equal(value.attemptedPRs,0);assert.equal(value.coverage[0].status,'PENDING');assert.equal(value.completedPRs,0);
});

test('continuation retains paid group receipts and rejects changed models, inputs or incomplete groups',()=>{
 const cohort={workflow:'CODEX_PLAN_DELEGATED_FIXED_CONTEXT',mode:'live',model:'model',implementationSha256:'engine',lockfileSha256:'lock',config:{},authentication:'chatgpt',apiKeyFallback:false,cliVersion:'test',reviewInputsSha256:'recipe',maxSessions:2};
 const planned=[{caseId:'first',snapshotSha256:'snapshot'}];
 const previous={id:'prior',cohort,cohortHash:sha(cohort),planned,sessionsStarted:1,results:[{caseId:'first',snapshotSha256:'snapshot',status:'ERROR',reason:'CODEX_SESSION_BUDGET',findings:[],usage:[{}],groups:[{id:'group',status:'COMPLETE'}]}]};
 const next=inheritRun(previous,{...cohort,maxSessions:3},[...planned,{caseId:'second',snapshotSha256:'other'}]);
 assert.equal(next.sessionsStarted,1);assert.equal(next.results[0].resumePending,true);assert.equal(next.results[0].groups[0].status,'COMPLETE');assert.equal(previous.results[0].status,'ERROR');
 assert.throws(()=>inheritRun(previous,{...cohort,model:'different'},planned),/review inputs/);
 // Product context and the missing-code check change what the model sees, so a continuation cannot switch them.
 assert.throws(()=>inheritRun(previous,{...cohort,contextMode:'product'},planned),/review inputs/);
 assert.throws(()=>inheritRun(previous,{...cohort,missingCodeCheck:true},planned),/review inputs/);
 assert.throws(()=>inheritRun(previous,cohort,[]),/preserve prior/);
 const bad=structuredClone(previous);bad.results[0].groups[0].status='STARTED';assert.throws(()=>inheritRun(bad,cohort,planned),/unconfirmed groups/);
 const preflightStop=structuredClone(previous);preflightStop.results[0].reason='CODEX_PLAN_LIMIT_UNCONFIRMED';preflightStop.results[0].groups=[];preflightStop.results[0].usage=[];preflightStop.sessionsStarted=0;
 assert.equal(inheritRun(preflightStop,cohort,planned).results[0].resumePending,true);
});

test('expanded Codex cohort dispatches only new PRs and keeps cumulative plan sessions',async t=>{
 const {store,backend,auth,limits,snapshot,instance,fields}=fixture(t);let calls=0;
 const execute=async()=>{calls++;return {exitCode:0,stdout:stream({type:'item.completed',item:{type:'agent_message',text:'{"schemaVersion":2,"findings":[]}'}},{type:'turn.completed',usage:{input_tokens:100,output_tokens:10,cached_input_tokens:0}}),stderr:''};};
 const opts={store,model:'gpt-6.1-sol',mode:'live',backend,auth,execute,limits};
 await runCodex({...opts,out:path.join(store,'first'),maxCases:1,maxSessions:1});
 const priorRun=read(path.join(store,'first','codex-run.json'));
 const second={...snapshot,caseId:'second'},hash=putObject(store,second),lock={...fields,cases:[...fields.cases,{id:'second',snapshotSha256:hash,language:'TypeScript'}]};
 writeJson(path.join(store,'lock.json'),{...lock,datasetSha256:sha(lock)});writeJson(path.join(store,'dataset.json'),{upstream:fields.upstream,instances:[instance,{...instance,id:'second'}]});
 writeJson(path.join(store,'preparation.json'),{summary:{frozen:2},cases:[{id:'case',status:'FROZEN'},{id:'second',status:'FROZEN'}]});
 const value=await runCodex({...opts,out:path.join(store,'second'),maxCases:2,maxSessions:2,priorRun});
 assert.equal(calls,2);assert.equal(value.completedPRs,2);assert.equal(value.sessionsStarted,2);assert.equal(value.meteredSessions,2);
 const actual=read(path.join(store,'second','codex-run.json'));assert.equal(actual.results[0].reusedFrom.runId,priorRun.id);
});

test('exhausted Codex allowance stops before inference even if more sessions are allowed',async t=>{
 const {store,backend,auth}=fixture(t);let calls=0;
 const value=await runCodex({store,out:path.join(store,'run'),model:'gpt-6.1-sol',mode:'live',backend,auth,
  limits:async()=>({primary:{usedPercent:100,windowMinutes:300},exhausted:true}),execute:async()=>{calls++;}});
 assert.equal(value.stopReason,'CODEX_PLAN_LIMIT');assert.equal(calls,0);assert.equal(value.sessionsStarted,0);
});

test('a timed-out review stays unconfirmed while later PRs can consume verified remaining plan allowance',async t=>{
 const {store,backend,auth,limits,snapshot,instance,fields}=fixture(t);const next={...snapshot,caseId:'second'},hash=putObject(store,next);
 const data={...fields,cases:[...fields.cases,{id:'second',snapshotSha256:hash,language:'TypeScript'}]};
 writeJson(path.join(store,'lock.json'),{...data,datasetSha256:sha(data)});writeJson(path.join(store,'dataset.json'),{upstream:fields.upstream,instances:[instance,{...instance,id:'second'}]});
 writeJson(path.join(store,'preparation.json'),{summary:{frozen:2},cases:[{id:'case',status:'FROZEN'},{id:'second',status:'FROZEN'}]});
 let calls=0;const execute=async()=>++calls===1?{exitCode:1,expired:true,stdout:'',stderr:''}:{exitCode:0,stdout:stream({type:'item.completed',item:{type:'agent_message',text:'{"schemaVersion":2,"findings":[]}'}},{type:'turn.completed',usage:{input_tokens:100,output_tokens:10}}),stderr:''};
 const value=await runCodex({store,out:path.join(store,'run'),model:'gpt-6.1-sol',mode:'live',maxCases:2,maxSessions:2,backend,auth,limits,execute});
 assert.equal(calls,2);assert.equal(value.status,'PARTIAL');assert.equal(value.completedPRs,1);assert.equal(value.sessionsStarted,2);assert.equal(value.meteredSessions,1);
 const run=read(path.join(store,'run','codex-run.json'));assert.equal(run.results[0].reason,'CODEX_TIMEOUT_UNCONFIRMED');assert.equal(run.results[0].groups[0].status,'FAILED');
});

const answer=value=>({exitCode:0,stdout:stream({type:'item.completed',item:{type:'agent_message',text:JSON.stringify(value)}},{type:'turn.completed',usage:{input_tokens:100,output_tokens:10,cached_input_tokens:0}}),stderr:''});
test('opt-in verification runs the production verifier as a second session and keeps possible findings',async t=>{
 const {store,backend,auth}=fixture(t);const limits=async()=>({primary:{usedPercent:10},secondary:{usedPercent:5},exhausted:false});
 // Cite the evidence ID exactly as the prompt shows it for the added line, as a real reviewer would.
 const finding=(issue,id)=>({filePath:'app.ts',lineNumber:0,anchorId:null,anchorText:'',agentType:'BUG',priority:'HIGH',issue,suggestion:'Restore the previous value.',
  evidence:{trigger:'Any caller reads the value.',before:'It returned 1.',after:'It returns 2.',fixPreserves:'Other exports keep working.',references:[{id}]}});
 const schemas=[];let calls=0,ref;
 const execute=async(_binary,args,{input})=>{calls++;schemas.push(path.basename(args[args.indexOf('--output-schema')+1]));assert.equal(input.includes('HIDDEN_BENCHMARK_ANSWER'),false);
  if(calls===1){ref=/\[new 1 (e1_[a-f0-9]{12})\] export const value = 2;/.exec(input)[1];
   return answer({schemaVersion:2,findings:[finding('Callers now receive the wrong configured value.',ref),finding('A dependent total is now miscalculated.',ref)]});}
  const data=JSON.parse(/\n(\{"candidates":.*\})\nEND_UNTRUSTED_CANDIDATES_/.exec(input)[1]);
  return answer({schemaVersion:1,decisions:data.candidates.map((c,i)=>i===0?{candidateId:c.candidateId,verdict:'CONFIRMED',reason:'The shown line changes the value.',remedy:'KEEP',references:[{id:ref}]}
   :{candidateId:c.candidateId,verdict:'UNVERIFIABLE',reason:'The dependent total is not supplied.',remedy:'KEEP',references:[]})});};
 const value=await runCodex({store,out:path.join(store,'run'),model:'gpt-6.1-sol',mode:'live',backend,auth,limits,execute,verifyFindings:true,maxUsedPercent:70});
 assert.equal(calls,2);assert.deepEqual(schemas,['output-schema.json','verification-schema.json']);
 assert.equal(value.completedPRs,1);assert.equal(value.sessionsStarted,2);assert.equal(value.meteredSessions,2);assert.equal(value.candidateReports,2);
 const run=read(path.join(store,'run','codex-run.json'));
 assert.equal(run.cohort.verifyFindings,true);assert.equal(run.cohort.maxUsedPercent,70);assert.equal(run.results[0].groups[0].sessions,2);
 assert.deepEqual(run.results[0].findings.map(f=>f.confidence??'CONFIRMED').sort(),['CONFIRMED','POSSIBLE']);
 assert.equal(run.results[0].verification[0].confirmed,1);assert.equal(run.results[0].verification[0].unverifiable,1);
});
test('the chosen usage stop ends the run before any session, and an unreadable window stops too',async t=>{
 const {store,backend,auth}=fixture(t);let calls=0;const execute=async()=>{calls++;return answer({schemaVersion:2,findings:[]});};
 const opts={store,model:'gpt-6.1-sol',mode:'live',backend,auth,execute,maxUsedPercent:70};
 for(const [name,snapshot,reason] of [['primary',{primary:{usedPercent:70},secondary:{usedPercent:5}},'CODEX_PLAN_LIMIT'],['weekly',{primary:{usedPercent:5},secondary:{usedPercent:71}},'CODEX_PLAN_LIMIT'],
  ['unknown',{primary:{usedPercent:5},secondary:null},'CODEX_PLAN_LIMIT_UNCONFIRMED']]){
  const value=await runCodex({...opts,out:path.join(store,name),limits:async()=>({...snapshot,exhausted:false})});
  assert.equal(value.stopReason,reason);assert.equal(value.sessionsStarted,0);assert.equal(value.coverage.find(c=>c.caseId==='case').status,'PENDING');
 }
 assert.equal(calls,0);
 const priorRun=read(path.join(store,'primary','codex-run.json'));
 const resumed=await runCodex({...opts,out:path.join(store,'resumed'),priorRun,limits:async()=>({primary:{usedPercent:10},secondary:{usedPercent:5},exhausted:false})});
 assert.equal(calls,1);assert.equal(resumed.completedPRs,1);
 await assert.rejects(runCodex({...opts,out:path.join(store,'bad'),maxUsedPercent:0,limits:async()=>({})}),/usage stop/);
});
test('continuation counts both sessions of a verified group and refuses to mix verified and unverified runs',()=>{
 const cohort={workflow:'CODEX_PLAN_DELEGATED_FIXED_CONTEXT',mode:'live',model:'model',implementationSha256:'engine',lockfileSha256:'lock',config:{},authentication:'chatgpt',apiKeyFallback:false,cliVersion:'test',reviewInputsSha256:'recipe',maxSessions:4,verifyFindings:true};
 const planned=[{caseId:'first',snapshotSha256:'snapshot'}];
 const previous={id:'prior',cohort,cohortHash:sha(cohort),planned,sessionsStarted:2,results:[{caseId:'first',snapshotSha256:'snapshot',status:'ERROR',reason:'CODEX_PLAN_LIMIT',findings:[],usage:[{},{}],groups:[{id:'group',status:'COMPLETE',sessions:2}]}]};
 const next=inheritRun(previous,cohort,planned);assert.equal(next.sessionsStarted,2);assert.equal(next.results[0].resumePending,true);
 const {verifyFindings,...unverified}=cohort;assert.equal(verifyFindings,true);
 assert.throws(()=>inheritRun(previous,unverified,planned),/review inputs/);
 const short=structuredClone(previous);short.results[0].usage=[{}];assert.equal(inheritRun(short,cohort,planned).results[0].resumePending,undefined);
});

test('Codex answer schemas accept the evidence IDs the reviewer issues', () => {
 // Codex must echo these IDs; a stale length in a schema rejects every review that has a finding.
 const {EVIDENCE_ID}=require(path.resolve(__dirname,'../../apps/backend/dist/services/ai/review-evidence-references.js'));
 const patterns=[];const walk=v=>{if(v&&typeof v==='object'){if(typeof v.pattern==='string'&&v.pattern.startsWith('^e1_'))patterns.push(v.pattern);Object.values(v).forEach(walk);}};
 for(const file of ['codex-output-schema.json','finding-verification-output-schema.json'])walk(read(path.join(__dirname,file)));
 assert.ok(patterns.length>=5);
 for(const p of patterns)assert.equal(p,EVIDENCE_ID.source);
});

test('rejects an unknown context mode and a missing-code check without verification, before any session', async()=>{
 const {runCodex}=require('./codex.cjs');
 await assert.rejects(runCodex({store:'.',out:'.',model:'m',contextMode:'everything'}),/context or missing-code/);
 await assert.rejects(runCodex({store:'.',out:'.',model:'m',missingCode:true}),/context or missing-code/);
 await assert.rejects(runCodex({store:'.',out:'.',model:'m',investigate:true}),/requires --context product/);
});

test('--investigate drives the product read-only tool loop through controller JSON and records each session', async t=>{
 const {store,backend,auth}=fixture(t);const limits=async()=>({primary:{usedPercent:10},secondary:{usedPercent:5},exhausted:false});
 const schemas=[];let calls=0;
 const execute=async(_binary,args,{input})=>{calls++;schemas.push(path.basename(args[args.indexOf('--output-schema')+1]));
  assert.equal(input.includes('HIDDEN_BENCHMARK_ANSWER'),false);assert.match(input,/Use only the controller JSON/);assert.match(input,/READ-ONLY INVESTIGATION/);
  if(calls===1){assert.match(input,/"toolsAllowed":true/);return answer({action:'tools',review:null,calls:[{name:'read_file',arguments:JSON.stringify({path:'app.ts'})}]});}
  // The second turn carries the real tool result read from the pinned snapshot.
  assert.match(input,/tool_result/);assert.match(input,/export const value = 2;/);
  return answer({action:'review',review:JSON.stringify({schemaVersion:2,findings:[]}),calls:[]});};
 const value=await runCodex({store,out:path.join(store,'run'),model:'gpt-6.1-sol',mode:'live',backend,auth,limits,execute,contextMode:'product',investigate:true});
 assert.equal(calls,2);assert.deepEqual(schemas,['turn-schema.json','turn-schema.json']);
 assert.equal(value.completedPRs,1);assert.equal(value.sessionsStarted,2);assert.equal(value.meteredSessions,2);assert.match(value.note,/investigation loop through controller JSON/);
 const run=read(path.join(store,'run','codex-run.json'));
 assert.equal(run.cohort.investigate,true);assert.equal(run.cohort.investigationDeadlineMs,900000);
 assert.equal(run.results[0].groups[0].sessions,2);
 assert.deepEqual(run.results[0].groups[0].investigation,{version:1,status:'COMPLETE',requests:2,toolCalls:1,reasons:[]});
 // A continuation cannot switch investigation on or off.
 const {investigate,...without}=run.cohort;assert.equal(investigate,true);
 assert.throws(()=>inheritRun({...run,cohortHash:sha(run.cohort)},without,run.planned),/review inputs/);
});

test('--investigate fails a group on malformed controller output instead of treating it as a clean review', async t=>{
 const {controllerTurn}=require('./codex.cjs');
 assert.deepEqual(controllerTurn({action:'review',review:'{}',calls:[]},true,'CLAUDE_CODE'),{stop_reason:'end_turn',content:[{type:'text',text:'{}'}]});
 for(const [raw,allowed] of [[{action:'tools',review:null,calls:[{name:'read_file',arguments:'{}'}]},false],[{action:'tools',review:null,calls:[{name:'run_shell',arguments:'{}'}]},true],
  [{action:'tools',review:null,calls:[{name:'read_file',arguments:'not json'}]},true],[{action:'tools',review:null,calls:[]},true],[{action:'review',review:null,calls:[]},true],[null,true]])
  assert.throws(()=>controllerTurn(raw,allowed,'CLAUDE_CODE'),e=>e.reason==='CLAUDE_CODE_INVALID_CONTROLLER_OUTPUT');
 const {store,backend,auth}=fixture(t);const limits=async()=>({primary:{usedPercent:10},secondary:{usedPercent:5},exhausted:false});
 const value=await runCodex({store,out:path.join(store,'bad'),model:'gpt-6.1-sol',mode:'live',backend,auth,limits,contextMode:'product',investigate:true,
  execute:async()=>answer({action:'tools',review:null,calls:[{name:'write_file',arguments:'{}'}]})});
 assert.equal(value.completedPRs,0);assert.equal(value.stopReason,null,'one malformed answer fails its case, not the whole run');
 const run=read(path.join(store,'bad','codex-run.json'));assert.equal(run.results[0].status,'ERROR');assert.equal(run.results[0].reason,'CODEX_INVALID_CONTROLLER_OUTPUT');assert.equal(run.results[0].groups[0].status,'FAILED');
});
