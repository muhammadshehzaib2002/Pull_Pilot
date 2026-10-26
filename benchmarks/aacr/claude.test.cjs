'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {subscriptionEnv,execArgs,parseEvents,preflight}=require('./claude-client.cjs');
const {runClaude}=require('./claude.cjs');
const {inheritRun}=require('./codex.cjs');
const {buildReport,markdown}=require('./claude-report.cjs');
const {sha,putObject,writeJson,read}=require('../pr-scale/common.cjs');
const stream=(...events)=>events.map(e=>JSON.stringify(e)).join('\n');
const complete={type:'result',subtype:'success',is_error:false,structured_output:{schemaVersion:2,findings:[]},
 usage:{input_tokens:100,output_tokens:10,cache_read_input_tokens:20,cache_creation_input_tokens:30},modelUsage:{'claude-test':{inputTokens:100}}};
function response(...events){return {exitCode:0,stdout:stream(...events),stderr:''};}
test('Claude subprocess drops API credentials, provider routing and nested-agent settings',()=>{
 const env=subscriptionEnv({Path:'bin',USERPROFILE:'home',USER:'mac-user',LOGNAME:'mac-user',CLAUDE_CONFIG_DIR:'login-directory',CODEX_HOME:'other',ANTHROPIC_API_KEY:'secret',ANTHROPIC_AUTH_TOKEN:'secret',CLAUDE_CODE_OAUTH_TOKEN:'secret',
  CLAUDE_CODE_USE_VERTEX:'1',ANTHROPIC_BASE_URL:'bad',NODE_OPTIONS:'bad',CLAUDECODE:'1',HTTP_PROXY:'bad',OPENAI_API_KEY:'secret'});
 assert.equal(env.CLAUDE_CONFIG_DIR,'login-directory');assert.equal(env.Path,'bin');assert.equal(env.USERPROFILE,'home');assert.equal(env.CLAUDE_CODE_SAFE_MODE,'1');assert.equal(env.USER,'mac-user');
 for(const key of ['LOGNAME','CODEX_HOME','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN','CLAUDE_CODE_USE_VERTEX','ANTHROPIC_BASE_URL','NODE_OPTIONS','CLAUDECODE','HTTP_PROXY','OPENAI_API_KEY'])assert.equal(env[key],undefined);
 const args=execArgs({model:'sonnet',schema:path.join(__dirname,'codex-output-schema.json')});
 for(const flag of ['--restricted','--safe-mode','--strict-mcp-config','--disable-slash-commands','--no-session-persistence','--no-chrome','--json-schema','--max-turns'])assert.ok(args.includes(flag));
 assert.equal(args[args.indexOf('--tools')+1],'');assert.equal(args[args.indexOf('--permission-mode')+1],'dontAsk');
 assert.equal(JSON.parse(args[args.indexOf('--settings')+1]).forceLoginMethod,'claudeai');
 for(const flag of ['--bare','--dangerously-skip-permissions','--fallback-model'])assert.equal(args.includes(flag),false);
});
test('Claude preflight accepts only current CLI and first-party saved subscription login',async()=>{
 const loggedIn={loggedIn:true,authMethod:'claude.ai',apiProvider:'firstParty',subscriptionType:'pro',email:'PRIVATE_ACCOUNT'};
 const execute=(value,version='2.1.310 (Claude Code)')=>async(_binary,args)=>
  ({exitCode:0,stdout:args[0]==='--version'?version:JSON.stringify(value),stderr:''});
 assert.deepEqual(await preflight('claude',execute(loggedIn)),{cliVersion:'2.1.310 (Claude Code)',authentication:'claude.ai',apiKeyFallback:false});
 for(const value of [{...loggedIn,authMethod:'api_key'},{...loggedIn,authMethod:'oauth_token'},{...loggedIn,apiProvider:'vertex'},{...loggedIn,subscriptionType:null},{...loggedIn,loggedIn:false}]){
  await assert.rejects(preflight('claude',execute(value)),e=>e.reason==='CLAUDE_CODE_SUBSCRIPTION_LOGIN_REQUIRED'&&!e.message.includes('PRIVATE_ACCOUNT'));
 }
 await assert.rejects(preflight('claude',execute(loggedIn,'2.1.247 (Claude Code)')),e=>e.reason==='CLAUDE_CODE_CLI_UPDATE_REQUIRED');
});
test('Claude structured output requires terminal success and usage including cached inputs',()=>{
 const result=parseEvents(response({type:'assistant',message:{content:[{type:'thinking',thinking:'PRIVATE_REASONING'},{type:'tool_use',name:'StructuredOutput'}]}},complete),'sonnet');
 assert.equal(result.usage[0].inputTokens,150);assert.equal(result.usage[0].cachedInputTokens,20);assert.equal(result.usage[0].cacheWriteTokens,30);
 assert.deepEqual(result.usage[0].actualModels,['claude-test']);assert.deepEqual(result.raw.findings,[]);assert.equal(JSON.stringify(result).includes('PRIVATE_REASONING'),false);
 const missing=structuredClone(complete);delete missing.structured_output;
 assert.throws(()=>parseEvents(response(missing),'sonnet'),e=>e.reason==='CLAUDE_CODE_INVALID_FINAL_JSON');
 const unmetered=structuredClone(complete);delete unmetered.usage;
 assert.throws(()=>parseEvents(response(unmetered),'sonnet'),e=>e.reason==='CLAUDE_CODE_USAGE_UNCONFIRMED');
 assert.throws(()=>parseEvents(response(complete,complete),'sonnet'),e=>e.reason==='CLAUDE_CODE_INVALID_EVENT_STREAM');
 assert.throws(()=>parseEvents(response({type:'assistant',message:{content:[{type:'tool_use',name:'Read'}]}},complete),'sonnet'),e=>e.reason==='CLAUDE_CODE_UNEXPECTED_TOOL_ACTIVITY');
 assert.throws(()=>parseEvents({...response(complete),expired:true},'sonnet'),e=>e.reason==='CLAUDE_CODE_TIMEOUT_UNCONFIRMED'&&e.usage.length===1);
 // Finding text about quotas must not masquerade as a provider limit error.
 assert.doesNotThrow(()=>parseEvents(response({...complete,result:'Potential rate limit handling bug'}),'sonnet'));
 assert.throws(()=>parseEvents(response({type:'result',subtype:'error_during_execution',is_error:true,errors:['You have hit your limit']}),'sonnet'),e=>e.reason==='CLAUDE_CODE_PLAN_LIMIT');
 assert.throws(()=>parseEvents(response({type:'rate_limit_event',rate_limit_info:{status:'allowed',isUsingOverage:true}},complete),'sonnet'),e=>e.reason==='CLAUDE_CODE_PLAN_LIMIT');
});
function fixture(t){
 const store=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pullpilot-claude-test-')));
 t.after(()=>{assert.equal(path.dirname(store),fs.realpathSync(os.tmpdir()));fs.rmSync(store,{recursive:true,force:true});});
 const content='export const value = 2;\n',file='app.ts';
 const diff='diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -1 +1 @@\n-export const value = 1;\n+export const value = 2;\n';
 const snapshot={schemaVersion:1,caseId:'first',repository:'a/b',headSha:'b'.repeat(40),baseSha:'a'.repeat(40),language:'TypeScript',diff,diffSha256:sha(diff),changedPaths:[file],
  inventory:[{path:file,blobSha:crypto.createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0`+content).digest('hex'),size:Buffer.byteLength(content),mode:'100644'}],contents:{[file]:content},sourceHashes:{[file]:sha(content)},availability:{treeTruncated:false,missingSourceFiles:0}};
 const snapshots=[snapshot,{...snapshot,caseId:'second'}],upstream={sha256:'upstream'};
 const fields={schemaVersion:1,split:'external-public-benchmark',upstream,comparisonRecipe:'merge-base-v1',cases:snapshots.map(s=>({id:s.caseId,snapshotSha256:putObject(store,s),language:s.language}))};
 writeJson(path.join(store,'lock.json'),{...fields,datasetSha256:sha(fields)});
 writeJson(path.join(store,'dataset.json'),{upstream,instances:snapshots.map(s=>({id:s.caseId,repository:s.repository,language:s.language,headSha:s.headSha,baseSha:s.baseSha,referenceComments:[{note:'HIDDEN_BENCHMARK_ANSWER'}]}))});
 writeJson(path.join(store,'preparation.json'),{summary:{frozen:2},cases:snapshots.map(s=>({id:s.caseId,status:'FROZEN'}))});
 const backend=file=>require(path.resolve(__dirname,'../../apps/backend/dist',file)),auth=async()=>({cliVersion:'test',authentication:'claude.ai',apiKeyFallback:false});
 const limits=async()=>({monitoring:'CLI_REPORTED_LIMITS',remainingAllowance:null,exhausted:false});
 return {store,backend,auth,limits};
}
test('Claude uses production grouping/rules, hides reference answers, resumes only undispatched PRs, and publishes separate reports',async t=>{
 const {store,backend,auth,limits}=fixture(t);let calls=0;
 const execute=async(_binary,args,{input,cwd})=>{calls++;assert.equal(input.includes('HIDDEN_BENCHMARK_ANSWER'),false);assert.ok(input.includes('software security and correctness reviewer'));
  assert.deepEqual(fs.readdirSync(cwd),['output-schema.json']);assert.ok(args.includes('--restricted'));return response(complete);};
 const opts={store,model:'sonnet',backend,auth,limits,execute,mode:'live',maxCases:2,maxSessions:1};
 const first=await runClaude({...opts,out:path.join(store,'v1')});assert.equal(first.completedPRs,1);assert.equal(first.stopReason,'CLAUDE_CODE_SESSION_BUDGET');
 assert.equal(first.workflow,'CLAUDE_CODE_PLAN_DELEGATED_FIXED_CONTEXT');assert.equal(first.billingMode,'CLAUDE_CODE_PLAN');assert.equal(first.coverage[1].status,'PENDING');
 const priorRun=read(path.join(store,'v1','claude-run.json'));
 const second=await runClaude({...opts,out:path.join(store,'v2'),maxSessions:2,priorRun});assert.equal(calls,2);assert.equal(second.completedPRs,2);assert.equal(second.sessionsStarted,2);
 const run=read(path.join(store,'v2','claude-run.json'));assert.equal(run.results[0].reusedFrom.runId,priorRun.id);assert.equal(fs.existsSync(path.join(store,'v2','codex-run.json')),false);
 const value=buildReport({dataset:read(path.join(store,'dataset.json')),manifest:read(path.join(store,'preparation.json')),lock:read(path.join(store,'lock.json')),run});
 assert.equal(value.precision,null);assert.equal(value.totalInputTokens,300);assert.equal(value.remainingPlanAllowance,undefined);
 assert.equal((JSON.stringify(value)+markdown(value)).includes('HIDDEN_BENCHMARK_ANSWER'),false);
 const foreign={...run.cohort,workflow:'CODEX_PLAN_DELEGATED_FIXED_CONTEXT',authentication:'chatgpt'};
 await assert.rejects(runClaude({...opts,out:path.join(store,'foreign'),priorRun:{...run,cohort:foreign,cohortHash:sha(foreign)}}),/authentication/);
});
test('a Claude plan limit halts subsequent dispatch and is never automatically replayed',async t=>{
 const {store,backend,auth,limits}=fixture(t);let calls=0;
 const execute=async()=>{calls++;return response({type:'result',subtype:'error_during_execution',is_error:true,errors:['Usage limit reached']});};
 const opts={store,out:path.join(store,'run'),model:'sonnet',backend,auth,limits,execute,mode:'live',maxCases:2,maxSessions:3};
 const value=await runClaude(opts);assert.equal(value.stopReason,'CLAUDE_CODE_PLAN_LIMIT');assert.equal(value.completedPRs,0);assert.equal(value.attemptedPRs,1);assert.equal(value.coverage[1].status,'PENDING');
 await runClaude(opts);assert.equal(calls,1);
 const priorRun=read(path.join(opts.out,'claude-run.json'));
 await runClaude({...opts,out:path.join(store,'next'),priorRun});assert.equal(calls,2); // only the previously undispatched second PR
 const report=buildReport({dataset:read(path.join(store,'dataset.json')),manifest:read(path.join(store,'preparation.json')),lock:read(path.join(store,'lock.json')),run:priorRun});
 assert.equal(report.totalInputTokens,null);assert.equal(report.unconfirmedSessions,1);
});
test('Claude planning does not invoke CLI auth, allowance checks, or inference',async t=>{
 const {store,backend}=fixture(t),forbidden=async()=>{throw Error('Must not call');};
 const value=await runClaude({store,out:path.join(store,'plan'),model:'sonnet',backend,auth:forbidden,limits:forbidden,execute:forbidden});
 assert.equal(value.status,'PLANNED_ONLY');assert.equal(value.sessionsStarted,0);assert.equal(value.billingMode,'CLAUDE_CODE_PLAN');
});
test('Claude continuation cannot use the legacy Codex recipe exception',()=>{
 const cohort={workflow:'CLAUDE_CODE_PLAN_DELEGATED_FIXED_CONTEXT',mode:'live',model:'sonnet',authentication:'claude.ai',apiKeyFallback:false,maxSessions:1,reviewInputsSha256:'new',implementationSha256:'engine',lockfileSha256:'lock',config:{},cliVersion:'test'};
 const previous={cohort:{...cohort,reviewInputsSha256:'old',recipe:'25820fec3bf82fb3470ea57811217fc122ae405b394cc01363baed2d89520db6'},sessionsStarted:0,planned:[],results:[]};previous.cohortHash=sha(previous.cohort);
 assert.throws(()=>inheritRun(previous,cohort,[]),/prompt contract/);
});
