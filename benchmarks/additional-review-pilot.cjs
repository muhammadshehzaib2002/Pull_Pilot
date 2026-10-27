'use strict';
const fs=require('node:fs'),path=require('node:path');
const {performance}=require('node:perf_hooks');
const {buildPanel}=require('./multi-defect-panel.cjs');
const {inputFor,implementationHash,ensureBuilt}=require('./run.cjs');
const {sha,corpusHash}=require('./lib.cjs');
const {writeJson}=require('./artifact-store.cjs');
const {createCodexPlanProvider}=require('./pr-scale/codex-plan.cjs');
const client=require('./aacr/codex-client.cjs');
const root=path.resolve(__dirname,'..'),read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
function makePlan({model='gpt-6.1-sol',maxSessions=44}={}){
 ensureBuilt();const corpus=buildPanel();
 if(!Number.isSafeInteger(maxSessions)||maxSessions<1||maxSessions>44)throw Error('Pilot cap must be 1-44 sessions');
 const ordered=[...corpus.cases].sort((a,b)=>sha(['additional-v1',a.id]).localeCompare(sha(['additional-v1',b.id])));
 const trials=ordered.flatMap(item=>(parseInt(sha(item.id).slice(0,2),16)%2?['baseline','additional']:['additional','baseline'])
  .map(variant=>({caseId:item.id,variant,inputSha256:sha(inputFor(item))})));
 const codeFiles=[__filename,path.join(__dirname,'multi-defect-panel.cjs'),path.join(__dirname,'pr-scale/codex-plan.cjs'),
  path.join(__dirname,'aacr/codex-client.cjs'),path.join(__dirname,'aacr/codex-limits.cjs'),
  path.join(__dirname,'aacr/codex-output-schema.json'),path.join(__dirname,'aacr/finding-verification-output-schema.json')];
 return {schemaVersion:1,workflow:'CODEX_ADDITIONAL_REVIEW_DEVELOPMENT_V1',model,reasoningEffort:'medium',maxSessions,maxUsedPercent:80,
  authentication:'chatgpt',apiKeyFallback:false,corpusSha256:corpusHash(corpus),implementationSha256:implementationHash(),
  runnerSha256:sha(codeFiles.map(file=>[path.relative(root,file).replaceAll('\\','/'),sha(fs.readFileSync(file))])),
  trials,scope:'Same current pipeline and occurrence-preserving dedupe in both variants. Only the optional additional search differs. All reported candidates use the same verifier. Ten authored development inputs, one pass each; not a holdout. No native tools, upstream writes, API keys or credits.'};
}
async function runPilot({out,binary,model='gpt-6.1-sol',maxSessions=44,mode='plan',providerFactory=createCodexPlanProvider,preflight=client.preflight}){
 if(!['plan','live'].includes(mode))throw Error('Expected plan or live mode');
 const plan=makePlan({model,maxSessions}),file=path.join(out,'plan.private.json');
 if(mode==='plan'){
  if(fs.existsSync(out))throw Error('Use a fresh pilot output directory');
  fs.mkdirSync(out,{recursive:true});writeJson(file,plan);writeJson(path.join(out,'corpus.private.json'),buildPanel());
  return {status:'PLANNED',inputs:10,trials:plan.trials.length,maxSessions};
 }
 if(!fs.existsSync(file)||sha(read(file))!==sha(plan))throw Error('Plan changed or is missing; no live request dispatched');
 const runFile=path.join(out,'run.private.json');if(fs.existsSync(runFile))throw Error('Never replay a started pilot; inspect its existing receipts');
 const corpus=read(path.join(out,'corpus.private.json'));if(corpusHash(corpus)!==plan.corpusSha256)throw Error('Corpus changed');
 const auth=await preflight(binary),run={schemaVersion:1,planSha256:sha(plan),auth,startedAt:new Date().toISOString(),status:'RUNNING',results:[]};
 const save=()=>writeJson(runFile,run);save();
 const backend=file=>require(path.join(root,'apps/backend/dist',file));
 const provider=providerFactory({backend,binary,model,out,maxSessions,maxUsedPercent:plan.maxUsedPercent,reviewPipeline:true,
  onProgress:row=>console.log(JSON.stringify(row))});
 for(const trial of plan.trials){
  const item=corpus.cases.find(item=>item.id===trial.caseId),input=inputFor(item);
  const result={...trial,status:'STARTED',usage:[],findings:[],startedAt:new Date().toISOString()};run.results.push(result);save();
  const start=performance.now();
  try{
   const receipts=new Map();
   result.findings=await provider.analyzeCode(input.diff,input.customRules,input.context,{
    signal:AbortSignal.timeout(330000),checkAdditionalFindings:trial.variant==='additional',verifyFindings:true,
    onUsage:value=>result.usage.push(value),onAdditionalReview:value=>{result.additionalReview=value;},onFindingVerification:value=>{result.verification=value;},
    checkpoint:async(step,operation)=>{const value=await operation();receipts.set(step,value);
     writeJson(path.join(out,`receipt-${run.results.length}-${step}.private.json`),value);return value;},
   });result.status='COMPLETE';
  }catch(error){
   result.status='FAILED';result.reason=error.reason??'REVIEW_FAILED';result.validationCode=error.validationCode??null;
   if(/^CODEX_/.test(result.reason)){run.status='STOPPED';run.stopReason=result.reason;}
  }finally{result.durationMs=performance.now()-start;save();}
  console.log(JSON.stringify({caseId:result.caseId,variant:result.variant,status:result.status,findings:result.findings.length,reason:result.reason??null}));
  if(run.status==='STOPPED')break;
 }
 if(run.status==='RUNNING')run.status='FINISHED';run.finishedAt=new Date().toISOString();save();
 return {status:run.status,completed:run.results.filter(row=>row.status==='COMPLETE').length,failed:run.results.filter(row=>row.status==='FAILED').length,
  unattempted:plan.trials.length-run.results.length};
}
if(require.main===module){const {cliArgs}=require('./pr-scale/common.cjs');const args=cliArgs(process.argv.slice(2),['mode','out','codex','model','max-sessions']);
 if(!args.out)throw Error('Require --out');
 runPilot({mode:args.mode??'plan',out:path.resolve(args.out),binary:args.codex??'codex.exe',model:args.model??'gpt-6.1-sol',maxSessions:Number(args['max-sessions']??44)})
  .then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.reason??error.message);process.exitCode=1;});
}
module.exports={makePlan,runPilot};
