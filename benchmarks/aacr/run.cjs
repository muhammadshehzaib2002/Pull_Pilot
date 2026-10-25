'use strict';
const fs=require('node:fs'),path=require('node:path');
const {read,sha,writeJson,getObject,cliArgs}=require('../pr-scale/common.cjs');
const {runPaired}=require('../pr-scale/run.cjs');const {gitSource}=require('./git-source.cjs');
const {validateRun}=require('../pr-scale/report.cjs');
const {resultSpendBound,confirmedRequests}=require('../pr-scale/spend-bound.cjs');
const root=path.resolve(__dirname,'../..');
function nextBatch({lock,previous,mode,providerName,model,rates,maxUsd,sameInput=(item,result)=>item.snapshotSha256===result.snapshotSha256}){
 if(previous.cohort.precedingSpend)throw Error('A multi-batch continuation needs the complete spend/evidence ledger; do not reset its budget');
 if(sha(previous.cohort)!==previous.cohortHash||previous.cohort.mode!==mode||previous.cohort.providerName!==providerName||previous.cohort.model!==model||sha(previous.cohort.pricing)!==sha(rates))throw Error('Previous run provider, mode, model or pricing differs');
 const costs=previous.results.map(r=>resultSpendBound(r,rates));
 if(costs.some(n=>n===null)||!Number.isFinite(maxUsd))throw Error('Previous spending cannot be bounded');
 const spent=costs.reduce((a,b)=>a+b,0),remaining=maxUsd-spent;if(remaining<=0)throw Error('Approved cumulative spend threshold already reached');
 const retired=new Set(previous.results.filter(r=>{const item=lock.cases.find(c=>c.id===r.caseId);return !item||!sameInput(item,r);}).map(r=>r.caseId));
 const excluded=new Set(previous.results.filter(r=>!retired.has(r.caseId)).map(r=>r.caseId));const {datasetSha256,...fields}=lock;
 const cases=fields.cases.filter(c=>!excluded.has(c.id));if(!cases.length)throw Error('No new prepared cases');
 const data={...fields,cases,complete:false,excludedPriorRun:{id:previous.id,cohortHash:previous.cohortHash,caseIds:[...excluded]}};
 return {lock:{...data,datasetSha256:sha(data)},maxUsd:remaining,precedingSpend:{runId:previous.id,cohortHash:previous.cohortHash,upperBoundUsd:spent,approvedTotalUsd:maxUsd,retiredCaseIds:[...retired]}};
}
function exportReview({dataset,lock,run,out,store,preparation,previousRuns=[]}){
 validateRun(lock,run);
 if(sha(dataset.upstream)!==sha(lock.upstream))throw Error('AACR dataset identity mismatch');
 const byId=new Map(dataset.instances.map(i=>[i.id,i]));
 const seen=new Set();
 for(const previous of previousRuns)if(sha(previous.cohort)!==previous.cohortHash||previous.cohort.mode!==run.cohort.mode||previous.cohort.providerName!==run.cohort.providerName||previous.cohort.model!==run.cohort.model)throw Error('Invalid preceding run');
 const retired=new Set(run.cohort.precedingSpend?.retiredCaseIds??[]),allResults=[...previousRuns,run].flatMap(origin=>origin.results),allUsage=allResults.flatMap(r=>r.usage);
 const trials=[...previousRuns,run].flatMap(origin=>origin.results.filter(result=>origin===run||!retired.has(result.caseId)).map(result=>{
  const key=result.caseId+':'+result.variant;if(seen.has(key))throw Error('Overlapping paid trials in combined coverage');seen.add(key);
  const instance=byId.get(result.caseId);if(!instance)throw Error('Result outside AACR dataset');
  return {instance_id:instance.instanceId,caseId:instance.id,variant:result.variant,status:result.status,simulated:result.simulated,originRunId:origin.id,originCohortHash:origin.cohortHash,
   repository:instance.repository,sourceCommit:instance.baseSha,baseSha:store?getObject(store,result.snapshotSha256).baseSha:instance.baseSha,headSha:instance.headSha,coverage:result.coverage??null,
   findings:result.findings.map(f=>({path:f.filePath,line:f.lineNumber,severity:f.priority,text:f.issue,suggestedFix:f.suggestion})),
   referenceComments:instance.referenceComments,usage:result.usage,costUsd:result.costUsd,spendUpperBoundUsd:resultSpendBound(result,run.cohort.pricing),durationMs:result.durationMs};
 }));
 const coverage=dataset.instances.map(instance=>({id:instance.id,repository:instance.repository,language:instance.language,
  preparationStatus:preparation?.cases.find(c=>c.id===instance.id)?.status??(lock.cases.some(c=>c.id===instance.id)?'FROZEN':'PENDING'),
  preparationReason:preparation?.cases.find(c=>c.id===instance.id)?.reason??null,
  prepared:lock.cases.some(c=>c.id===instance.id)||trials.some(t=>t.caseId===instance.id),variants:Object.fromEntries(['baseline','investigation'].map(variant=>{
   const trial=trials.find(t=>t.caseId===instance.id&&t.variant===variant);return [variant,trial?.status??(preparation?.cases.find(c=>c.id===instance.id)?.status==='ERROR'?'UNAVAILABLE':'PENDING')];
  }))}));
 const summary={schemaVersion:1,dataset:'AACR-Bench',upstream:dataset.upstream,advertisedPRs:dataset.summary.advertisedPRs,
  availablePRs:dataset.instances.length,preparedPRs:coverage.filter(c=>c.prepared).length,attemptedPRs:new Set(trials.map(t=>t.caseId)).size,
  preparationErrors:coverage.filter(c=>c.preparationStatus==='ERROR').length,unpreparedPRs:coverage.filter(c=>!c.prepared).length,
  referenceComments:dataset.summary.referenceComments,annotationWarnings:dataset.summary.annotationWarnings,
  mode:run.cohort.mode,runId:run.id,actualModelRequests:run.cohort.mode==='live'
   ?(allResults.every(r=>confirmedRequests(r)!==null)?allResults.reduce((n,r)=>n+confirmedRequests(r),0):null):0,
  qualityEligible:run.qualityEligible&&!previousRuns.length,continuationOf:run.cohort.continuationOf??null,previousRunIds:previousRuns.map(r=>r.id),
  retiredPriorCaseIds:[...retired],
  accountedRequestUpperBound:[...previousRuns,run].reduce((n,r)=>n+r.requestsChargedUpperBound,0),
  inputTokens:allResults.length&&allResults.every(t=>t.usage.length&&t.usage.every(u=>u.inputTokens!==null))?allUsage.reduce((n,u)=>n+u.inputTokens,0):null,
  outputTokens:allResults.length&&allResults.every(t=>t.usage.length&&t.usage.every(u=>u.outputTokens!==null))?allUsage.reduce((n,u)=>n+u.outputTokens,0):null,
  spendUpperBoundUsd:allResults.length&&allResults.every(t=>resultSpendBound(t,run.cohort.pricing)!==null)?allResults.reduce((n,t)=>n+resultSpendBound(t,run.cohort.pricing),0):null,
  precision:null,recall:null,f1:null,scoringStatus:'PENDING_REFERENCE_MATCHING',
  note:'Simulations provide no review-quality evidence. No automatic string match is reported as accuracy. External AACR references retain original categories and left/right anchors.',
  trials:trials.length,statuses:Object.fromEntries(['baseline','investigation'].map(variant=>[variant,Object.fromEntries([...new Set(coverage.map(c=>c.variants[variant]))].map(status=>[status,coverage.filter(c=>c.variants[variant]===status).length]))]))};
 fs.mkdirSync(out,{recursive:true});writeJson(path.join(out,'aacr-summary.json'),summary);writeJson(path.join(out,'aacr-coverage.json'),coverage);
 // Evaluation-only file; never passed to sourceFactory, provider, or production tools.
 writeJson(path.join(out,'aacr-judge-packet.json'),{schemaVersion:1,instructions:'Match findings semantically against the reference issues; preserve unmatched valid issues and duplicate judgments. Do not compare different category, context or failed-run denominator policies without disclosure.',trials});
 fs.writeFileSync(path.join(out,'pullpilot-findings.jsonl'),trials.map(({referenceComments,...trial})=>JSON.stringify(trial)).join('\n')+'\n');
 return summary;
}
async function main(){
 const opts=cliArgs(process.argv.slice(2),['store','lock','out','mode','provider','model','max-requests','max-cases','rates','max-usd','continue-from','exclude-run','credential-alias']);
 if(!opts.out)throw Error('Require --out run-directory');
 const store=path.resolve(opts.store??'.benchmark-datasets/aacr'),dataset=read(path.join(store,'dataset.json')),mode=opts.mode??'plan';
 let lock=read(opts.lock??path.join(store,'lock.json'));
 if(opts['exclude-run']&&opts['continue-from'])throw Error('Choose either continuation or a disjoint next batch');
 const priorRun=opts['continue-from']?read(opts['continue-from']):undefined;
 const priorEvidence=priorRun?.cohort.precedingSpend?.evidenceFile;
 if(priorEvidence&&(!path.resolve(priorEvidence).startsWith(root+path.sep)||path.basename(priorEvidence)!=='run.json'))throw Error('Preceding evidence must stay in the benchmark workspace');
 const previousRuns=opts['exclude-run']?[read(opts['exclude-run'])]:priorEvidence?[read(priorEvidence)]:[],rates=opts.rates?read(opts.rates):null;
 let maxUsd=opts['max-usd']?Number(opts['max-usd']):null,precedingSpend=null;
 if(previousRuns.length){
  ({lock,maxUsd,precedingSpend}=nextBatch({lock,previous:previousRuns[0],mode,providerName:opts.provider,model:opts.model,rates,maxUsd,
   sameInput:(item,result)=>{const current=getObject(store,item.snapshotSha256),prior=getObject(store,result.snapshotSha256);return current.headSha===prior.headSha&&current.diffSha256===prior.diffSha256;}}));
  precedingSpend.evidenceFile=path.resolve(opts['exclude-run']??priorEvidence);
  fs.mkdirSync(path.resolve(opts.out),{recursive:true});writeJson(path.join(path.resolve(opts.out),'batch-lock.json'),lock);
 }
 if(lock.comparisonRecipe!=='merge-base-v1')throw Error('AACR requires a corrected merge-base lock; prepare the dataset first');
 // Validate dataset association before any provider dispatch.
 if(sha(lock.upstream)!==sha(dataset.upstream)||lock.cases.some(item=>!dataset.instances.some(i=>i.id===item.id&&i.baseSha===(item.sourceCommit??item.baseSha)&&i.headSha===item.headSha)))throw Error('AACR source identity mismatch');
 let provider;const providerName=mode==='live'?opts.provider:'MOCK',model=mode==='live'?opts.model:'mock:no-model';
 if(mode==='live'){
  if(!opts.provider||!opts.model||!opts.rates||!opts['max-usd'])throw Error('Live AACR run needs explicit provider, model, dated rates and positive spend threshold');
  require('dotenv').config({path:path.join(root,'.env.benchmark'),quiet:true});
  if(opts['credential-alias']){
   if(opts.provider!=='GROQ'||opts['credential-alias']!=='GROK_API_KEY'||!process.env.GROK_API_KEY?.startsWith('gsk_'))throw Error('Explicit alias requires a Groq-format credential and GROQ provider');
   process.env.GROQ_API_KEY=process.env.GROK_API_KEY;
  }
  require('../../packages/cli/lib/engine.cjs').applyProviderEnv({provider:opts.provider,model:opts.model});
 }
 const {ensureBuilt,implementationHash}=require('../run.cjs');ensureBuilt();const backend=file=>require(path.join(root,'apps/backend/dist',file));
 if(mode==='live'){
  const keys={OPENAI:'OPENAI_API_KEY',CLAUDE:'ANTHROPIC_API_KEY',GEMINI:'GEMINI_API_KEY',GROK:'GROK_API_KEY',GROQ:'GROQ_API_KEY',DEEPSEEK:'DEEPSEEK_API_KEY',OLLAMA:null};
  if(!Object.hasOwn(keys,opts.provider))throw Error('Unknown provider');
  provider=require('../../packages/cli/lib/engine.cjs').createProvider({provider:opts.provider,model:opts.model,apiKey:keys[opts.provider]?process.env[keys[opts.provider]]:undefined},backend);
 }
 const recipe=sha(fs.readdirSync(__dirname).filter(n=>n.endsWith('.cjs')&&!n.endsWith('.test.cjs')).sort().map(n=>[n,sha(fs.readFileSync(path.join(__dirname,n)))]));
 const run=await runPaired({lock,store,out:path.resolve(opts.out),backend,provider,mode,model,providerName,
  maxCases:Number(opts['max-cases']??dataset.instances.length),maxRequests:Number(opts['max-requests']??10),
  rates,maxUsd,implementationSha256:implementationHash(),
  priorRun,precedingSpend,
  sourceRecipe:'aacr-git-object-v1:'+recipe,sourceFactory:snapshot=>{
   if(!dataset.instances.some(i=>i.id===snapshot.caseId&&i.repository===snapshot.repository&&i.baseSha===(snapshot.provenance.sourceCommit??snapshot.baseSha)&&i.headSha===snapshot.headSha))throw Error('AACR snapshot identity mismatch');
   return gitSource(store,snapshot);
  }});
 const preparationFile=path.join(store,'preparation.json');
 console.log(JSON.stringify(exportReview({dataset,lock,run,out:path.resolve(opts.out),store,preparation:fs.existsSync(preparationFile)?read(preparationFile):undefined,previousRuns}),null,2));
 if(run.status==='PARTIAL'||run.results.some(r=>['ERROR','UNCONFIRMED'].includes(r.status)))process.exitCode=2;
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={exportReview,nextBatch,main};
