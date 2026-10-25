'use strict';
// Continue on unattempted PRs while retaining conservative reservations for
// earlier unmetered calls. No failed or partially reviewed PR is replayed.
const fs=require('node:fs'),path=require('node:path');
const {read,sha,getObject,writeJson,cliArgs}=require('../pr-scale/common.cjs');
const {spendBound,resultSpendBound}=require('../pr-scale/spend-bound.cjs');
const {runPaired}=require('../pr-scale/run.cjs');
const {gitSource}=require('./git-source.cjs');
const {exportReview}=require('./run.cjs');
const {installGeminiSpendGuard}=require('./gemini-spend-guard.cjs');
const root=path.resolve(__dirname,'../..');
const limits={
 'GEMINI:gemini-2.5-flash':{input:1048576,output:8192,source:'https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash'},
 'GEMINI:gemini-3.8-flash':{input:1048576,output:8192,source:'https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash'},
 'GROQ:openai/gpt-oss-120b':{input:131072,output:65536,source:'https://console.groq.com/docs/model/openai/gpt-oss-120b'},
};
function requestBound(model,rates){
 const cap=limits[model],rate=rates?.models?.[model];
 if(!cap||!rate||![rate.inputPerMillion,rate.outputPerMillion,rate.cachedInputPerMillion??0].every(n=>Number.isFinite(n)&&n>=0))throw Error('Cannot bound this model');
 return (cap.input*Math.max(rate.inputPerMillion,rate.cachedInputPerMillion??0)+cap.output*rate.outputPerMillion)/1e6;
}
function reserveRuns(runs){
 const seen=new Set(),ids=new Set();let upperBoundUsd=0;
 const evidence=runs.map(run=>{
  if(sha(run.cohort)!==run.cohortHash||ids.has(run.id)||run.cohort.mode!=='live')throw Error('Invalid or duplicate prior run');ids.add(run.id);
  const model=run.cohort.providerName+':'+run.cohort.model;
  let knownTokenBoundUsd=0,uncertainRequestSlots=0;
  for(const result of run.results){
   const key=sha([model,result.caseId,result.variant,result.snapshotSha256]);
   if(seen.has(key))throw Error('Overlapping prior receipts; select authoritative continuations');seen.add(key);
   if(result.model!==model||result.usage.some(u=>u.provider+':'+u.model!==model))throw Error('Prior model identity mismatch');
   const confirmed=resultSpendBound(result,run.cohort.pricing);
   if(confirmed!==null){knownTokenBoundUsd+=confirmed;continue;}
   const reported=result.usage.length?spendBound(result.usage,run.cohort.pricing):0;
   if(reported===null)throw Error('Cannot bound reported usage');
   knownTokenBoundUsd+=reported;
   const pending=result.groups.filter(g=>g.status==='DISPATCH_RESERVED');
   if(!pending.length||pending.some(g=>!Number.isSafeInteger(g.reservation)||g.reservation<1||g.reservation>5))throw Error('Missing bounded dispatch evidence');
   // Deliberately do not deduct observed responses from uncertain group slots.
   uncertainRequestSlots+=pending.reduce((n,g)=>n+g.reservation,0);
  }
  const perRequest=uncertainRequestSlots?requestBound(model,run.cohort.pricing):0;
  const bound=knownTokenBoundUsd+uncertainRequestSlots*perRequest;upperBoundUsd+=bound;
  return {runId:run.id,cohortHash:run.cohortHash,artifactSha256:sha(run),model,knownTokenBoundUsd,uncertainRequestSlots,
   uncertainRequestReservationUsd:uncertainRequestSlots*perRequest,upperBoundUsd:bound,limits:limits[model]??null};
 });
 // A preceding ledger is not permission to omit its underlying paid evidence.
 for(const run of runs){const prior=run.cohort.precedingSpend;if(!prior)continue;
  const required=prior.evidence?.map(e=>e.runId)??[prior.runId];
  if(required.some(id=>!ids.has(id)))throw Error('Missing preceding spend evidence');
  for(const item of prior.evidence??[]){const actual=runs.find(r=>r.id===item.runId);
   if(sha(actual)!==item.artifactSha256||actual.cohortHash!==item.cohortHash)throw Error('Preceding spend evidence changed');}
  if(prior.runId&&runs.find(r=>r.id===prior.runId)?.cohortHash!==prior.cohortHash)throw Error('Preceding cohort changed');
 }
 return {schemaVersion:1,policy:'full-model-reservation-for-unconfirmed-slots-v1',evidence,upperBoundUsd,
  note:'Conservative stopping allowance, not an invoice. Unknown usage remains unknown; reservations are not confirmed charges.'};
}
function remainingLock(lock,runs,provider,model){
 const attempted=new Set(runs.filter(r=>r.cohort.providerName===provider&&r.cohort.model===model).flatMap(r=>r.results.map(x=>x.caseId)));
 const {datasetSha256,...fields}=lock;
 const value={...fields,cases:fields.cases.filter(c=>!attempted.has(c.id)),complete:false,excludedAttemptedCaseIds:[...attempted].sort()};
 return {...value,datasetSha256:sha(value)};
}
async function main(){
 const opts=cliArgs(process.argv.slice(2),['runs','store','out','mode','model','rates','max-usd','max-requests','max-cases']);
 if(!opts.runs||!opts.out||!opts['max-usd'])throw Error('Require --runs authoritative-run-files --out new-directory --max-usd approved-cumulative-threshold');
 const mode=opts.mode??'plan';if(!['plan','live'].includes(mode))throw Error('Choose plan or live');
 const out=path.resolve(opts.out);if(fs.existsSync(path.join(out,'run.json')))throw Error('Use a new output directory and include this run in the next ledger');
 const store=path.resolve(opts.store??'.benchmark-datasets/aacr'),runs=opts.runs.split(',').map(read),ledger=reserveRuns(runs);
 const approvedTotalUsd=Number(opts['max-usd']),remainingUsd=approvedTotalUsd-ledger.upperBoundUsd;
 if(!Number.isFinite(approvedTotalUsd)||remainingUsd<=0)throw Error('No remaining approved spending allowance');
 const dataset=read(path.join(store,'dataset.json')),original=read(path.join(store,'lock.json'));
 if(original.comparisonRecipe!=='merge-base-v1'||sha(original.upstream)!==sha(dataset.upstream))throw Error('Invalid source dataset');
 const providerName='GEMINI',model=opts.model??'gemini-2.5-flash',rates=read(opts.rates??path.join(__dirname,'gemini-pricing-20261025.json'));
 const lock=remainingLock(original,runs,providerName,model);if(!lock.cases.length)throw Error('No unattempted prepared PRs');
 const maxRequestSpendUsd=requestBound(providerName+':'+model,rates);
 const {ensureBuilt,implementationHash}=require('../run.cjs');ensureBuilt();
 const backend=file=>require(path.join(root,'apps/backend/dist',file));
 if(backend('services/ai/ai-request-policy.js').MAX_AI_OUTPUT_TOKENS!==limits['GEMINI:gemini-2.5-flash'].output)throw Error('Configured output limit changed; update the reservation before dispatch');
 fs.mkdirSync(out,{recursive:true});
 let provider,guard;
 if(mode==='live'){
  const credentials=require('dotenv').parse(fs.readFileSync(path.join(root,'.env.benchmark')));
  if(!credentials.GEMINI_API_KEY)throw Error('No Gemini benchmark credential');
  const engine=require('../../packages/cli/lib/engine.cjs');engine.applyProviderEnv({provider:providerName,model});
  provider=engine.createProvider({provider:providerName,model,apiKey:credentials.GEMINI_API_KEY},backend);
  guard=installGeminiSpendGuard(provider,{model,rates,maximumRequestUsd:maxRequestSpendUsd,maximumOutputTokens:8192,remainingUsd,
   save:value=>writeJson(path.join(out,'request-spend-ledger.json'),value),fail:()=>new (backend('services/ai/ai-request-policy.js').AiRequestError)('ai-request-unconfirmed','Gemini')});
 }
 fs.mkdirSync(out,{recursive:true});writeJson(path.join(out,'spend-ledger.json'),{...ledger,approvedTotalUsd,remainingUsd});writeJson(path.join(out,'batch-lock.json'),lock);
 const sourceRecipe='aacr-ledger-continuation-v1:'+sha(fs.readdirSync(__dirname).filter(n=>n.endsWith('.cjs')&&!n.endsWith('.test.cjs')).sort().map(n=>[n,sha(fs.readFileSync(path.join(__dirname,n)))]));
 const run=await runPaired({lock,store,out,backend,provider,mode,model,providerName,rates,maxUsd:remainingUsd,
  maxRequests:Number(opts['max-requests']??2000),maxCases:Number(opts['max-cases']??196),implementationSha256:implementationHash(),
  precedingSpend:{...ledger,approvedTotalUsd},sourceRecipe,sourceFactory:snapshot=>{
   if(!dataset.instances.some(i=>i.id===snapshot.caseId&&i.repository===snapshot.repository&&i.headSha===snapshot.headSha&&i.baseSha===(snapshot.provenance.sourceCommit??snapshot.baseSha)))throw Error('Source identity mismatch');
   return gitSource(store,snapshot);
  }});
 if(guard){run.requestSpendGuard={status:guard.ledger.status,reservedOrMeteredUsd:guard.total(),maximumRequestUsd:maxRequestSpendUsd};
  if(guard.ledger.status==='SPEND_RESERVATION'){run.stopReason='SPEND_RESERVATION';run.status='PARTIAL';}writeJson(path.join(out,'run.json'),run);}
 exportReview({dataset,lock,run,out,store,preparation:read(path.join(store,'preparation.json'))});
 const value={status:run.status,stopReason:run.stopReason??null,previousReservationUsd:ledger.upperBoundUsd,approvedTotalUsd,remainingUsd,
  trials:run.results.length,meteredResponses:run.results.reduce((n,r)=>n+r.usage.length,0),candidateReports:run.results.reduce((n,r)=>n+r.findings.length,0)};
 console.log(JSON.stringify(value,null,2));if(run.status==='PARTIAL')process.exitCode=2;
}
if(require.main===module)main().catch(()=>{console.error('Continuation stopped; inspect saved receipts and configuration. No credentials are logged.');process.exitCode=1;});
module.exports={requestBound,reserveRuns,remainingLock};
