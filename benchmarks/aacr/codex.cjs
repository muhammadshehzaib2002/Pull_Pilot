'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {read,sha,writeJson,getObject,cliArgs}=require('../pr-scale/common.cjs');
const {validateLock}=require('../pr-scale/freeze.cjs');
const {validateSnapshot,preparedContext}=require('../pr-scale/snapshot-adapter.cjs');
const {launch,execArgs,parseEvents,preflight}=require('./codex-client.cjs');
const root=path.resolve(__dirname,'../..');
function summary(dataset,manifest,run){
 const coverage=dataset.instances.map(item=>{const result=run.results.find(r=>r.caseId===item.id),source=manifest.cases.find(c=>c.id===item.id);
  const undispatched=result?.reason==='CODEX_SESSION_BUDGET'&&!result.groups.length;
  return {caseId:item.id,repository:item.repository,language:item.language,inputStatus:source?.status??'PENDING',inputReason:source?.reason??null,
   status:undispatched?'PENDING':result?.status??(source?.status==='FROZEN'?'PENDING':'UNAVAILABLE'),reason:result?.reason??null,files:result?.coverage?.files??[]};});
 const usage=run.results.flatMap(r=>r.usage);
 return {schemaVersion:1,workflow:'CODEX_PLAN_DELEGATED_FIXED_CONTEXT',runId:run.id,cohortHash:run.cohortHash,status:run.status,stopReason:run.stopReason??null,
  billingMode:'CHATGPT_CODEX_PLAN',apiKeyFallback:false,model:run.cohort.model,cliVersion:run.cohort.cliVersion??null,
  availablePRs:dataset.instances.length,preparedPRs:manifest.summary.frozen,plannedPRs:run.planned.length,attemptedPRs:run.results.filter(r=>r.groups.length).length,
  completedPRs:run.results.filter(r=>r.status==='COMPLETE').length,candidateReports:run.results.reduce((n,r)=>n+r.findings.length,0),
  sessionsStarted:run.sessionsStarted,meteredSessions:usage.length,inputTokens:usage.reduce((n,u)=>n+u.inputTokens,0),outputTokens:usage.reduce((n,u)=>n+u.outputTokens,0),
  apiCostUsd:null,remainingPlanAllowance:null,precision:null,recall:null,f1:null,coverage,
  note:'Uses Codex ChatGPT sign-in, not a Platform API key. Token counts do not reveal remaining plan allowance or a dollar charge. Fixed-context delegated baseline only; no search/read investigation loop, deterministic scanners or hosted queue/delivery. Findings are unadjudicated. Not pooled with hosted API results.'};
}
async function runCodex({store,out,model,maxCases=5,maxSessions=10,mode='plan',binary=process.platform==='win32'?'codex.exe':'codex',backend,execute=launch,auth=preflight,temporaryRoot=os.tmpdir()}){
 if(!['plan','live'].includes(mode)||![maxCases,maxSessions].every(n=>Number.isSafeInteger(n)&&n>0&&n<=1000))throw Error('Invalid Codex benchmark limits');
 const lock=validateLock(read(path.join(store,'lock.json'))),dataset=read(path.join(store,'dataset.json')),manifest=read(path.join(store,'preparation.json'));
 if(lock.comparisonRecipe!=='merge-base-v1'||sha(lock.upstream)!==sha(dataset.upstream))throw Error('Invalid AACR source identity');
 const selected=lock.cases.slice(0,maxCases);for(const item of selected){const s=validateSnapshot(getObject(store,item.snapshotSha256));
  if(!dataset.instances.some(i=>i.id===item.id&&i.repository===s.repository&&i.headSha===s.headSha&&i.baseSha===(s.provenance?.sourceCommit??s.baseSha)))throw Error('Source dataset association mismatch');}
 const config={...backend('services/config.service.js').DEFAULT_AIPR_CONFIG,review_rules:{version:1,builtin_packs:true,scoped:[]},guidelines:[]};
 const {implementationHash}=require('../run.cjs');
 const recipe=sha(['codex.cjs','codex-client.cjs','codex-output-schema.json'].map(n=>[n,sha(fs.readFileSync(path.join(__dirname,n)))]));
 const cohort={workflow:'CODEX_PLAN_DELEGATED_FIXED_CONTEXT',mode,model,datasetSha256:lock.datasetSha256,implementationSha256:implementationHash(),recipe,config,
  lockfileSha256:sha(fs.readFileSync(path.join(root,'package-lock.json'))),maxCases,maxSessions,authentication:'chatgpt',apiKeyFallback:false};
 if(mode==='live')Object.assign(cohort,await auth(binary));
 const cohortHash=sha(cohort),file=path.join(out,'codex-run.json');fs.mkdirSync(out,{recursive:true});
 const run=fs.existsSync(file)?read(file):{schemaVersion:1,id:crypto.randomUUID(),cohort,cohortHash,startedAt:new Date().toISOString(),planned:selected.map(c=>({caseId:c.id,snapshotSha256:c.snapshotSha256})),sessionsStarted:0,results:[],qualityEligible:false};
 if(run.cohortHash!==cohortHash)throw Error('Codex cohort changed; use a new output directory');
 const save=()=>writeJson(file,run);for(const r of run.results)if(r.status==='STARTED'){r.status='UNCONFIRMED';r.reason='INTERRUPTED_NO_AUTOMATIC_REPLAY';run.stopReason=r.reason;}
 if(mode==='plan'){run.status='PLANNED_ONLY';save();return summary(dataset,manifest,run);}
 run.status='RUNNING';save();
 const {BaseAiProvider}=backend('services/ai/providers/base.provider.js');
 const {DiffFilterService}=backend('services/diff-filter.service.js'),grouping=backend('services/review-groups.js');
 const {resolveGroupRules,}=backend('services/review-rules/planner.js'),{ruleReceipt}=backend('services/review-rules/resolver.js');
 const {deduplicate}=backend('services/ai/finding-dedup.service.js');
 for(const item of selected){
  if(run.stopReason)break;if(run.results.some(r=>r.caseId===item.id))continue;
  const snapshot=getObject(store,item.snapshotSha256),filtered=DiffFilterService.filterDiff(snapshot.diff,config),context=preparedContext(snapshot,backend,config);
  const plan=grouping.planReviewGroups(filtered.filteredDiff,filtered.ignoredFiles,context),resolved=resolveGroupRules(plan,config,[],undefined,{REVIEW_RULE_PACKS_MODE:'on'});
  const result={caseId:item.id,snapshotSha256:item.snapshotSha256,status:'STARTED',findings:[],usage:[],groups:[],coverage:grouping.coverageForPlan(plan),ruleReceipts:Object.values(resolved).map(ruleReceipt)};
  if(plan.files.some(f=>f.reason==='GROUP_LIMIT'))throw Error('Group limit exceeded');
  run.results.push(result);save();
  try{
   for(const group of plan.groups){
    if(run.sessionsStarted>=maxSessions)throw Object.assign(Error('limit'),{reason:'CODEX_SESSION_BUDGET'});
    const temp=fs.realpathSync(fs.mkdtempSync(path.join(temporaryRoot,'pullpilot-codex-')));
    try{
     const schema=path.join(temp,'output-schema.json');fs.copyFileSync(path.join(__dirname,'codex-output-schema.json'),schema);
     const provider=new class extends BaseAiProvider{
      async analyzeCode(diff,rules,ctx,options){const request=this.prepareReview('CODEX',diff,rules,ctx,options);
       const prompt='Review only the supplied change and context using the following PullPilot rules. No tools, file edits, commits, pushes, web access, or access to benchmark answers. Missing context is a limitation, not proof of a bug. Return the required JSON.\n\n'+request.systemPrompt+'\n\n'+request.userPrompt;
       const args=execArgs({model,schema});
       run.sessionsStarted++;result.groups.push({id:group.id,status:'STARTED',promptSha256:sha(prompt),promptBytes:Buffer.byteLength(prompt)});save();
       const response=await execute(binary,args,{cwd:temp,input:prompt,timeoutMs:180000});
       let parsed;try{parsed=parseEvents(response,model);}catch(error){result.usage.push(...(error.usage??[]));save();throw error;}
       result.usage.push(...parsed.usage);save();return this.reviewResponse(parsed.raw,diff,ctx,request.maxContextChars);
      }
     }('');
     const findings=await provider.analyzeCode(group.diff,resolved[group.id].ownerRules,grouping.contextForReviewGroup(context,group),{reviewGuidance:resolved[group.id].guidance});
     result.findings=deduplicate([...result.findings,...findings]);result.groups.at(-1).status='COMPLETE';
     for(const f of result.coverage.files)if(f.groupId===group.id)f.status='REVIEWED';save();
    }finally{
     if(path.dirname(temp)!==fs.realpathSync(temporaryRoot)||!path.basename(temp).startsWith('pullpilot-codex-'))throw Error('Temporary workspace boundary changed');
     fs.rmSync(temp,{recursive:true,force:true});
    }
   }
   result.coverage=grouping.finishCoverage(result.coverage);result.status=result.coverage.status==='COMPLETE'?'COMPLETE':'PARTIAL';
  }catch(error){result.status='ERROR';result.reason=/^CODEX_[A-Z_]+$/.test(error.reason??'')?error.reason:'CODEX_REVIEW_VALIDATION_FAILED';run.stopReason=result.reason;}
  save();
 }
 run.status=run.stopReason?'PARTIAL':'FINISHED';run.finishedAt=new Date().toISOString();save();return summary(dataset,manifest,run);
}
async function main(){
 const opts=cliArgs(process.argv.slice(2),['store','out','mode','model','max-cases','max-sessions','codex']);
 if(!opts.out||!opts.model)throw Error('Require --out directory --model Codex-model');
 const {ensureBuilt}=require('../run.cjs');ensureBuilt();const backend=file=>require(path.join(root,'apps/backend/dist',file));
 const store=path.resolve(opts.store??'.benchmark-datasets/aacr'),out=path.resolve(opts.out);
 const value=await runCodex({store,out,model:opts.model,mode:opts.mode??'plan',maxCases:Number(opts['max-cases']??5),maxSessions:Number(opts['max-sessions']??10),binary:opts.codex??(process.platform==='win32'?'codex.exe':'codex'),backend});
 writeJson(path.join(out,'codex-summary.json'),value);writeJson(path.join(out,'codex-coverage.json'),value.coverage);
 if(value.status!=='PLANNED_ONLY'){
  const run=read(path.join(out,'codex-run.json')),dataset=read(path.join(store,'dataset.json'));
  writeJson(path.join(out,'codex-judge-packet.json'),{schemaVersion:1,workflow:value.workflow,runId:run.id,cohortHash:run.cohortHash,
   instructions:'Evaluation only: semantically verify findings against upstream references. No automated accuracy claim.',
   trials:run.results.map(r=>({caseId:r.caseId,status:r.status,findings:r.findings,referenceComments:dataset.instances.find(i=>i.id===r.caseId).referenceComments}))});
 }
 console.log(JSON.stringify({...value,coverage:undefined},null,2));if(value.status==='PARTIAL')process.exitCode=2;
}
if(require.main===module)main().catch(error=>{console.error(/^CODEX_[A-Z_]+$/.test(error.reason??'')?error.reason:'Codex benchmark stopped; inspect configuration and saved receipts. No API-key fallback was attempted.');process.exitCode=1;});
module.exports={runCodex,summary};
