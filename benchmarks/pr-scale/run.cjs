'use strict';
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');const {performance}=require('node:perf_hooks');
const {read,sha,writeJson,getObject,cliArgs}=require('./common.cjs');const {validateLock}=require('./freeze.cjs');
const {trialContext,investigationForGroup}=require('./snapshot-adapter.cjs');const {estimateCost}=require('../lib.cjs');
const root=path.resolve(__dirname,'../..');
const {resultSpendBound}=require('./spend-bound.cjs');
class BudgetStop extends Error {constructor(reason){super(reason);this.reason=reason;}}
function mockProvider(backend) {
 const {BaseAiProvider}=backend('services/ai/providers/base.provider.js');const {runInvestigation}=backend('services/ai/investigation-loop.js');
 return new class extends BaseAiProvider {
  async completeJson(){return {schemaVersion:2,findings:[]};}
  async analyzeCode(diff,rules,context,options){
   const request=this.prepareReview('MOCK',diff,rules,context,options,options.investigation?32768:0);
   if(!options.investigation)return [];
   const file=backend('services/diff-filter.service.js').DiffFilterService.splitDiffByFile(diff)[0]?.filename;
   const result=await runInvestigation({provider:'MOCK',request,options:options.investigation,complete:async messages=>messages.length===1
    ?{content:[{type:'tool_use',id:'mock-read',name:'read_file',input:{path:file}}],stop_reason:'tool_use'}
    :{content:[{type:'text',text:'{"schemaVersion":2,"findings":[]}'}],stop_reason:'end_turn'}});
   return this.reviewResponse(result.raw,diff,context,result.maxContextChars);
  }
 }('');
}
function runnerHash(){return sha(fs.readdirSync(__dirname).filter(n=>n.endsWith('.cjs')&&!n.endsWith('.test.cjs')).sort().map(n=>[n,sha(fs.readFileSync(path.join(__dirname,n)))]));}
async function runPaired({lock,store,out,backend,provider,mode='mock',model='mock:no-model',providerName='MOCK',maxRequests=10,maxCases=50,timeoutMs=180000,rates=null,maxUsd=null,implementationSha256='test',sourceFactory,sourceRecipe='frozen-json-v1',priorRun,precedingSpend=null,maxRequestSpendUsd=null,subscription=null}) {
 validateLock(lock);if(!['plan','mock','live','subscription'].includes(mode))throw new Error('Invalid run mode');
 if(mode==='subscription'&&(!provider||providerName!=='CODEX_PLAN'||subscription?.authentication!=='chatgpt'||subscription.apiKeyFallback!==false||rates!==null||maxUsd!==null))throw new Error('Subscription evaluation requires a ChatGPT-only Codex adapter without API pricing');
 if(!Number.isSafeInteger(maxRequests)||maxRequests<1||!Number.isSafeInteger(maxCases)||maxCases<1)throw new Error('Invalid benchmark limits');
 if(maxRequestSpendUsd!==null&&(!Number.isFinite(maxRequestSpendUsd)||maxRequestSpendUsd<=0))throw new Error('Invalid per-request spend reservation');
 if(mode==='live'&&(!provider||!rates||!Number.isFinite(maxUsd)||maxUsd<=0))throw new Error('Live evaluation requires explicit provider, rates and spend threshold');
 if(mode==='live'&&(!/^https:\/\//.test(rates.source??'')||!Number.isFinite(Date.parse(rates.asOf))||!rates.models||!Object.keys(rates.models).length
  ||Object.values(rates.models).some(rate=>!Number.isFinite(rate.inputPerMillion)||rate.inputPerMillion<0||!Number.isFinite(rate.outputPerMillion)||rate.outputPerMillion<0)))throw new Error('Live pricing needs dated provenance and valid model rates before dispatch');
 const config={...backend('services/config.service.js').DEFAULT_AIPR_CONFIG,review_rules:{version:1,builtin_packs:true,scoped:[]},guidelines:[],security:{...backend('services/config.service.js').DEFAULT_AIPR_CONFIG.security,osv:false,semgrep:false}};
 const cohort={datasetSha256:lock.datasetSha256,runnerSha256:runnerHash(),implementationSha256,lockfileSha256:sha(fs.readFileSync(path.join(root,'package-lock.json'))),mode,providerName,model,contextRecipe:'prepared-v1',sourceRecipe,rules:'builtin-on-no-dashboard',timeoutMs,pricing:rates,config,
  spendPolicy:'full-input-no-cache-discount-upper-bound-v1',precedingSpend,...(priorRun?{continuationOf:{runId:priorRun.id,cohortHash:priorRun.cohortHash}}:{})};
 if(maxRequestSpendUsd!==null)cohort.maxRequestSpendUsd=maxRequestSpendUsd;
 if(mode==='subscription')cohort.subscription=subscription;
 const cohortHash=sha(cohort),selected=lock.cases.slice(0,maxCases);
 const planned=selected.flatMap((item,index)=>(index%2?['investigation','baseline']:['baseline','investigation']).map(variant=>({caseId:item.id,variant,snapshotSha256:item.snapshotSha256,language:item.language})));
 const runFile=path.join(out,'run.json');fs.mkdirSync(out,{recursive:true});
 let run=fs.existsSync(runFile)?read(runFile):{schemaVersion:1,id:crypto.randomUUID(),cohort,cohortHash,startedAt:new Date().toISOString(),planned,requestsChargedUpperBound:0,results:[],scope:'Paired review core over frozen source: baseline prepared context versus production discovery plus bounded investigation. No queues, GitHub delivery or customer data.',qualityEligible:['live','subscription'].includes(mode)&&!precedingSpend};
 if(priorRun&&!fs.existsSync(runFile)){
  if(sha(priorRun.cohort)!==priorRun.cohortHash||['implementationSha256','lockfileSha256','mode','providerName','model','contextRecipe','rules','timeoutMs','pricing','config'].some(key=>sha(priorRun.cohort[key])!==sha(cohort[key])))throw new Error('Continuation changes review inputs, model or production implementation');
  const financialLedger=value=>value?Object.fromEntries(['runId','cohortHash','upperBoundUsd','approvedTotalUsd','evidenceFile'].map(key=>[key,value[key]])):null;
  if(priorRun.cohort.datasetSha256!==cohort.datasetSha256&&(['runnerSha256','sourceRecipe'].some(key=>priorRun.cohort[key]!==cohort[key])||sha(financialLedger(priorRun.cohort.precedingSpend))!==sha(financialLedger(precedingSpend))))throw new Error('Dataset extension must preserve runner, source and spending ledger');
  if(!priorRun.planned.every(old=>planned.some(p=>p.caseId===old.caseId&&p.variant===old.variant&&p.snapshotSha256===old.snapshotSha256)))throw new Error('Continuation must preserve every previously planned input');
  const seen=new Set();
  for(const previous of priorRun.results){
   const key=previous.caseId+':'+previous.variant;
   if(seen.has(key)||!planned.some(p=>p.caseId===previous.caseId&&p.variant===previous.variant&&p.snapshotSha256===previous.snapshotSha256))throw new Error('Invalid continuation result');seen.add(key);
   const result=structuredClone(previous);result.reusedFrom={runId:priorRun.id,cohortHash:priorRun.cohortHash,originalStatus:previous.status};
   // A post-response cost stop is finalized offline only if EVERY planned group
   // has a completed receipt. No incomplete/unknown request is ever replayed.
   if(result.status==='BUDGET_STOP'&&result.reason==='UNCONFIRMED_COST'&&result.coverage&&result.groups.length>0
    &&new Set(result.groups.map(g=>g.id)).size===result.groups.length
    &&result.groups.every(g=>g.status==='COMPLETE')&&result.coverage.files.filter(f=>f.groupId).every(f=>f.status==='REVIEWED'&&result.groups.some(g=>g.id===f.groupId))){
    result.coverage=backend('services/review-groups.js').finishCoverage(result.coverage);
    result.status=result.coverage.status==='COMPLETE'&&!result.checks?.some(c=>c.status==='DEGRADED')?'COMPLETE':'PARTIAL';delete result.reason;
   }
   run.results.push(result);
  }
  run.requestsChargedUpperBound=priorRun.requestsChargedUpperBound;
  run.qualityEligible=false;
  run.continuationNote='Reused paid receipts from a different orchestration cohort; inputs/model/production config matched. Inspect both cohorts before interpreting comparisons.';
 }
 if(run.cohortHash!==cohortHash||sha(run.planned)!==sha(planned))throw new Error('Resume settings, source or implementation changed; use a new output directory');
 run.budgetHistory??=[];run.budgetHistory.push({at:new Date().toISOString(),maxRequests,maxUsd});
 const save=()=>writeJson(runFile,run);
 for(const result of run.results)if(result.status==='STARTED'){result.status='UNCONFIRMED';result.reason='INTERRUPTED_NO_AUTOMATIC_REPLAY';}
 save();
 if(mode==='plan'){run.status='PLANNED_ONLY';run.finishedAt=new Date().toISOString();save();return run;}
 if(!provider)provider=mockProvider(backend);
 const {DiffFilterService}=backend('services/diff-filter.service.js'),grouping=backend('services/review-groups.js');
 const {resolveGroupRules}=backend('services/review-rules/planner.js'),{ruleReceipt}=backend('services/review-rules/resolver.js');
 const {runSecurityProbes}=backend('services/security/run-probes.js'),{deduplicate}=backend('services/ai/finding-dedup.service.js'),{bindFindingAnchors}=backend('services/ai/review-anchors.js');
 const totalCost=()=>{const costs=run.results.map(r=>resultSpendBound(r,rates));return costs.every(c=>c!==null)?costs.reduce((a,b)=>a+b,0):null;};
 run.status='RUNNING';delete run.stopReason;save();
 for(const item of planned){
  if(run.results.some(r=>r.caseId===item.caseId&&r.variant===item.variant))continue;
  if(run.requestsChargedUpperBound>=maxRequests){run.stopReason='REQUEST_BUDGET';break;}
  if(mode==='live'&&run.results.length){const cost=totalCost();if(cost===null||cost>=maxUsd){run.stopReason=cost===null?'UNCONFIRMED_COST':'SPEND_THRESHOLD';break;}}
  const snapshot=getObject(store,item.snapshotSha256);if(snapshot.caseId!==item.caseId)throw new Error('Frozen case mismatch');
  const result={...item,status:'STARTED',findings:[],usage:[],groups:[],promptBudgets:[],model:providerName+':'+model,simulated:mode==='mock',costUsd:null};run.results.push(result);save();
  const started=performance.now(),signal=AbortSignal.timeout(timeoutMs);
  try{
   const filtered=DiffFilterService.filterDiff(snapshot.diff,config);
   result.ignoredFiles=filtered.ignoredFiles;
   const trial=await trialContext({snapshot,backend,variant:item.variant,config,signal,source:sourceFactory?await sourceFactory(snapshot):undefined});
   result.contextDiscovery=trial.context?.discovery??null;
   const plan=grouping.planReviewGroups(filtered.filteredDiff,filtered.ignoredFiles,trial.context);
   result.coverage=grouping.coverageForPlan(plan);
   if(plan.files.some(f=>f.reason==='GROUP_LIMIT'))throw new Error('Review group cap exceeded');
   const resolved=resolveGroupRules(plan,config,[],undefined,{REVIEW_RULE_PACKS_MODE:'on'});result.ruleReceipts=Object.values(resolved).map(ruleReceipt);
   const scan=await runSecurityProbes(config.security,filtered.filteredDiff);result.checks=scan.checks;
   const modelFindings=[];
   for(const group of plan.groups){
    const reservation=item.variant==='investigation'?5:1;
    if(run.requestsChargedUpperBound+reservation>maxRequests)throw new BudgetStop('REQUEST_BUDGET');
    if(mode==='live'&&maxRequestSpendUsd!==null){
     const costs=run.results.map(r=>r===result&&!r.groups.length&&!r.usage.length?0:resultSpendBound(r,rates));
     if(costs.some(c=>c===null))throw new BudgetStop('UNCONFIRMED_COST');
     if(costs.reduce((a,b)=>a+b,0)+reservation*maxRequestSpendUsd>maxUsd)throw new BudgetStop('SPEND_RESERVATION');
    }
    run.requestsChargedUpperBound+=reservation;result.groups.push({id:group.id,status:'DISPATCH_RESERVED',reservation});save();
    let report;
    const options={signal,reviewGuidance:resolved[group.id].guidance,otherChanges:grouping.otherChangesForGroup?.(plan,group)||undefined,onPromptBudget:receipt=>{result.promptBudgets.push(receipt);},onUsage:usage=>{result.usage.push(usage);save();}};
    if(item.variant==='investigation')options.investigation=investigationForGroup({snapshot,backend,source:trial.source,ignore:config.ignore,signal,onReport:value=>{report=value;}});
    const findings=await provider.analyzeCode(group.diff,resolved[group.id].ownerRules,grouping.contextForReviewGroup(trial.context,group),options);
    if(item.variant==='investigation'&&(!report||!Number.isSafeInteger(report.requests)||report.requests<1||report.requests>5))throw new Error('Provider did not complete bounded investigation protocol');
    modelFindings.push(...findings);
    const receipt=result.groups.at(-1);Object.assign(receipt,{status:'COMPLETE',...(report?{investigation:report}:{}),requests:report?.requests??1});
    run.requestsChargedUpperBound-=reservation-receipt.requests;
    if(report)result.coverage.investigations=[...(result.coverage.investigations??[]),{...report,groupId:group.id}];
    for(const file of result.coverage.files)if(file.groupId===group.id)file.status='REVIEWED';
    // Preserve each completed paid group even if a later group fails.
    result.findings=deduplicate(bindFindingAnchors([...modelFindings,...scan.findings],filtered.filteredDiff));save();
    if(mode==='live'){const cost=totalCost();if(cost===null||cost>=maxUsd)throw new BudgetStop(cost===null?'UNCONFIRMED_COST':'SPEND_THRESHOLD');}
   }
   result.coverage=grouping.finishCoverage(result.coverage);result.sourceReads={...trial.source.counters};
   result.findings=deduplicate(bindFindingAnchors([...modelFindings,...scan.findings],filtered.filteredDiff));
   result.status=plan.groups.length?'COMPLETE':'SKIPPED';
   if(result.coverage.status!=='COMPLETE'||scan.checks.some(c=>c.status==='DEGRADED'))result.status='PARTIAL';
  }catch(error){result.status=error instanceof BudgetStop?'BUDGET_STOP':'ERROR';result.reason=error.reason??'BENCHMARK_CASE_ERROR';if(Number.isInteger(error.status)&&error.status>=400&&error.status<=599)result.httpStatus=error.status;if(error instanceof BudgetStop)run.stopReason=error.reason;
   if(mode==='subscription'&&(/^CODEX_/.test(result.reason)||['ai-request-unconfirmed','ai-timeout'].includes(result.reason)))run.stopReason=result.reason;
  }
  result.durationMs=performance.now()-started;result.costUsd=estimateCost(result.usage,rates);result.spendUpperBoundUsd=resultSpendBound(result,rates);save();if(run.stopReason)break;
 }
 run.status=!run.stopReason&&run.results.length===run.planned.length?'FINISHED':'PARTIAL';run.finishedAt=new Date().toISOString();save();return run;
}
async function main(argv=process.argv.slice(2)){
 const opts=cliArgs(argv,['lock','store','out','mode','provider','model','max-requests','max-cases','rates','max-usd']);
 if(!opts.lock||!opts.out)throw new Error('Require --lock frozen-lock.json and --out run-directory');
 const mode=opts.mode??'plan';let provider;const providerName=mode==='live'?opts.provider:'MOCK',model=mode==='live'?opts.model:'mock:no-model';
 if(mode==='live'){
  if(!opts.provider||!opts.model)throw new Error('Live mode needs an explicit provider and model');
  require('dotenv').config({path:path.join(root,'.env.benchmark'),quiet:true});
  require('../../packages/cli/lib/engine.cjs').applyProviderEnv({provider:opts.provider,model:opts.model});
 }
 const backend=file=>require(path.join(root,'apps/backend/dist',file));
 const {ensureBuilt,implementationHash}=require('../run.cjs');ensureBuilt();
 if(mode==='live'){
  const keys={GEMINI:'GEMINI_API_KEY',GROK:'GROK_API_KEY',CLAUDE:'ANTHROPIC_API_KEY',OPENAI:'OPENAI_API_KEY',GROQ:'GROQ_API_KEY',DEEPSEEK:'DEEPSEEK_API_KEY',OLLAMA:null};
  if(!Object.hasOwn(keys,opts.provider))throw new Error('Unknown provider');
  provider=require('../../packages/cli/lib/engine.cjs').createProvider({provider:opts.provider,model:opts.model,apiKey:keys[opts.provider]?process.env[keys[opts.provider]]:undefined},backend);
 }
 const run=await runPaired({lock:read(opts.lock),store:path.resolve(opts.store??path.join(root,'.benchmark-datasets/pr-scale')),out:path.resolve(opts.out),backend,provider,mode,providerName,model,maxRequests:Number(opts['max-requests']??10),maxCases:Number(opts['max-cases']??50),rates:opts.rates?read(opts.rates):null,maxUsd:opts['max-usd']?Number(opts['max-usd']):null,implementationSha256:implementationHash()});
 console.log(JSON.stringify({runId:run.id,status:run.status,planned:run.planned.length,recorded:run.results.length,stopReason:run.stopReason??null,qualityEligible:run.qualityEligible}));
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={runPaired,mockProvider,runnerHash};
