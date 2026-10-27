'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {runPilot}=require('./additional-review-pilot.cjs');
const {writeJson}=require('./artifact-store.cjs');
function setup(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'additional-pilot-'));
 t.after(()=>{assert.equal(path.dirname(dir),os.tmpdir());fs.rmSync(dir,{recursive:true,force:true});});return path.join(dir,'run');}
test('planning freezes inputs and caps without authentication or inference',async t=>{
 const out=setup(t);let called=false;
 const result=await runPilot({out,mode:'plan',preflight:async()=>{called=true;},providerFactory:()=>{called=true;}});
 assert.equal(called,false);assert.equal(result.trials,20);assert.equal(result.maxSessions,44);
 const plan=JSON.parse(fs.readFileSync(path.join(out,'plan.private.json')));
 assert.equal(plan.apiKeyFallback,false);assert.equal(plan.maxUsedPercent,80);
 await assert.rejects(runPilot({out,mode:'plan'}),/fresh/);
});
test('a changed plan stops before auth or inference and started live runs are never replayed',async t=>{
 const out=setup(t);await runPilot({out,mode:'plan'});
 let called=false;const preflight=async()=>{called=true;return {};};
 const file=path.join(out,'plan.private.json'),plan=JSON.parse(fs.readFileSync(file));
 writeJson(file,{...plan,maxSessions:43});
 await assert.rejects(runPilot({out,mode:'live',preflight}),/Plan changed/);assert.equal(called,false);
 writeJson(file,plan);writeJson(path.join(out,'run.private.json'),{status:'STARTED'});
 await assert.rejects(runPilot({out,mode:'live',preflight}),/Never replay/);assert.equal(called,false);
});
test('both variants keep verification and source identical while only additional search is toggled',async t=>{
 const out=setup(t);await runPilot({out,mode:'plan'});const seen=[];
 const result=await runPilot({out,mode:'live',preflight:async()=>({authentication:'chatgpt',apiKeyFallback:false}),providerFactory:()=>({
  analyzeCode:async(diff,rules,context,options)=>{seen.push({diff,rules,context,additional:options.checkAdditionalFindings});assert.equal(options.verifyFindings,true);return [];},
 })});
 assert.equal(result.completed,20);assert.equal(seen.length,20);
 for(let i=0;i<seen.length;i+=2){assert.deepEqual({...seen[i],additional:false},{...seen[i+1],additional:false});assert.notEqual(seen[i].additional,seen[i+1].additional);}
});
