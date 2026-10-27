'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createCodexPlanProvider}=require('./codex-plan.cjs');
const {read}=require('./common.cjs');
const backend=file=>require(path.resolve(__dirname,'../../apps/backend/dist',file));
const diff='diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -1 +1 @@\n-old();\n+next();';
const allowance=async()=>({primary:{usedPercent:10},secondary:{usedPercent:2},exhausted:false});
const response=raw=>({exitCode:0,stdout:[{type:'item.completed',item:{type:'agent_message',text:JSON.stringify(raw)}},{type:'turn.completed',usage:{input_tokens:100,output_tokens:20,cached_input_tokens:0}}].map(r=>JSON.stringify(r)).join('\n'),stderr:''});
function setup(t,overrides={}){
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'codex-plan-test-'));
 t.after(()=>{assert.equal(path.dirname(out),os.tmpdir());fs.rmSync(out,{recursive:true,force:true});});
 return {out,provider:createCodexPlanProvider({backend,binary:'codex',model:'gpt-6.1-sol',out,limits:allowance,...overrides})};
}
test('subscription baseline strips API credentials, disables native tools and records observed usage',async t=>{
 const {subscriptionEnv}=require('../aacr/codex-client.cjs');
 assert.equal(subscriptionEnv({OPENAI_API_KEY:'private',ANTHROPIC_API_KEY:'private',PATH:'bin'}).OPENAI_API_KEY,undefined);
 let called=0;const usage=[];const {out,provider}=setup(t,{execute:async(_binary,args,options)=>{
  called++;assert.ok(args.includes('--ignore-user-config'));assert.ok(args.includes('forced_login_method="chatgpt"'));assert.ok(args.includes('features.shell_tool=false'));
  assert.equal(options.signal instanceof AbortSignal,true);assert.ok(!options.input.includes('PRIVATE_ANSWER'));
  return response({schemaVersion:2,findings:[]});
 }});
 assert.deepEqual(await provider.analyzeCode(diff,[],undefined,{signal:new AbortController().signal,onUsage:u=>usage.push(u)}),[]);
 assert.equal(called,1);assert.equal(usage[0].provider,'CODEX_PLAN');
 const journal=read(path.join(out,'codex-sessions.private.json'));assert.equal(journal.sessions[0].status,'COMPLETE');assert.equal(journal.apiKeyFallback,false);
});
test('subscription investigation uses production tool loop with controlled JSON turns',async t=>{
 let turns=0,report,tools=0;const {provider}=setup(t,{execute:async(_binary,_args,options)=>{
  turns++;assert.ok(options.input.includes('toolsAllowed'));
  return response(turns===1?{action:'tools',review:null,calls:[{name:'read_file',arguments:'{"path":"caller.ts"}'}]}:
   {action:'review',review:'{"schemaVersion":2,"findings":[]}',calls:[]});
 }});
 const saved=new Map();const investigation={beforeTurn:async()=>{},execute:async(name,input)=>{tools++;assert.equal(name,'read_file');assert.equal(input.path,'caller.ts');return {content:'The supported caller invokes next().'};},
  checkpoint:async(key,run)=>{if(!saved.has(key))saved.set(key,await run());return saved.get(key);},onComplete:value=>{report=value;}};
 assert.deepEqual(await provider.analyzeCode(diff,[],undefined,{investigation}),[]);
 assert.equal(turns,2);assert.equal(tools,1);assert.equal(report.requests,2);assert.equal(report.status,'COMPLETE');
});
test('allowance buffer and unavailable quota stop before any inference',async t=>{
 for(const snapshot of [{primary:{usedPercent:80},secondary:{usedPercent:2}}, {primary:{usedPercent:1},secondary:{usedPercent:100}}, {primary:{usedPercent:1}}]){
  let called=false;const {provider}=setup(t,{limits:async()=>snapshot,execute:async()=>{called=true;}});
  await assert.rejects(provider.analyzeCode(diff),e=>['CODEX_ALLOWANCE_BUFFER','CODEX_PLAN_LIMIT_UNCONFIRMED'].includes(e.reason));assert.equal(called,false);
 }
});
test('an unconfirmed CLI session is never automatically replayed',async t=>{
 let called=0;const {provider}=setup(t,{execute:async()=>{called++;return {exitCode:1,expired:true,stdout:'',stderr:''};}});
 await assert.rejects(provider.analyzeCode(diff),e=>e.reason==='CODEX_TIMEOUT_UNCONFIRMED');
 await assert.rejects(provider.analyzeCode(diff),e=>e.reason==='CODEX_UNCONFIRMED_SESSION');assert.equal(called,1);
});
test('unsafe session bounds are rejected and cancelled calls do not launch a process',async t=>{
 assert.throws(()=>setup(t,{maxUsedPercent:100}),/safety limits/);
 const {launch}=require('../aacr/codex-client.cjs');let called=false;
 const abort=new AbortController();abort.abort();
 const result=await launch('codex',[],{signal:abort.signal},()=>{called=true;});assert.equal(result.expired,true);assert.equal(called,false);
});
test('cancellation terminates an owned in-flight subprocess', {timeout:10000},async()=>{
 const {launch}=require('../aacr/codex-client.cjs');const abort=new AbortController();
 const pending=launch(process.execPath,['-e','setInterval(()=>{},1000)'],{signal:abort.signal,timeoutMs:8000});
 const timer=setTimeout(()=>abort.abort(),100);
 try{const result=await pending;assert.equal(result.expired,true);assert.notEqual(result.exitCode,0);}finally{clearTimeout(timer);}
});
test('CLI refuses an existing plan before authentication and preserves the original receipt',t=>{
 const {spawnSync}=require('node:child_process');const out=fs.mkdtempSync(path.join(os.tmpdir(),'codex-plan-existing-'));
 t.after(()=>{assert.equal(path.dirname(out),os.tmpdir());fs.rmSync(out,{recursive:true,force:true});});
 const receipt=path.join(out,'plan.json');fs.writeFileSync(receipt,'{"original":true}\n');
 const result=spawnSync(process.execPath,[path.join(__dirname,'codex-plan.cjs'),'--lock','unused-lock.json','--out',out,'--model','gpt-6.1-sol','--codex',path.join(out,'nonexistent.exe')],{encoding:'utf8',windowsHide:true});
 assert.equal(result.status,1);assert.match(result.stderr,/CODEX_EXISTING_RUN_DIRECTORY/);assert.equal(fs.readFileSync(receipt,'utf8'),'{"original":true}\n');
});
