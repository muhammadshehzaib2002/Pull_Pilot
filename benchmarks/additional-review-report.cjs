'use strict';
const fs=require('node:fs'),path=require('node:path');
const {sha,corpusHash,labelTemplate,score}=require('./lib.cjs');
const {writeJson}=require('./artifact-store.cjs');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));

function normalizedRun(plan,run,corpus,variant){
 if(!['FINISHED','STOPPED'].includes(run.status)||run.planSha256!==sha(plan)||corpusHash(corpus)!==plan.corpusSha256)throw Error('Incomplete or mismatched pilot evidence');
 const trials=plan.trials.filter(row=>row.variant===variant);
 const results=trials.map(trial=>{
  const matches=run.results.filter(row=>row.caseId===trial.caseId&&row.variant===variant);
  if(matches.length>1)throw Error('Duplicate trial');
  const row=matches[0];if(row&&row.inputSha256!==trial.inputSha256)throw Error('Input hash mismatch');
  return {caseId:trial.caseId,repetition:1,inputSha256:trial.inputSha256,status:row?.status==='COMPLETE'?'ok':row?'error':'unattempted',
   reason:row?.reason??null,durationMs:row?.durationMs??0,costUsd:null,usage:row?.usage??[],findings:row?.findings??[],
   ...(row?.additionalReview?{additionalReview:row.additionalReview}:{}),...(row?.verification?{verification:row.verification}:{})};
 });
 return {schemaVersion:1,id:sha([run.planSha256,variant]),mode:'subscription',provider:'CODEX_PLAN',model:plan.model,
  corpusSha256:plan.corpusSha256,implementationSha256:plan.implementationSha256,runnerSha256:plan.runnerSha256,
  timingScope:'review-core-including-subscription-start-and-allowance-checks',scope:plan.scope,
  startedAt:run.startedAt,finishedAt:run.finishedAt,variant,results};
}
function exportReport(source,out){
 const plan=read(path.join(source,'plan.private.json')),run=read(path.join(source,'run.private.json')),corpus=read(path.join(source,'corpus.private.json'));
 fs.mkdirSync(out,{recursive:true});const report={schemaVersion:1,planSha256:sha(plan),pilotRunSha256:sha(run),
  corpusSha256:plan.corpusSha256,implementationSha256:plan.implementationSha256,runnerSha256:plan.runnerSha256,
  model:plan.model,reasoningEffort:plan.reasoningEffort,variants:{},limits:{maxSessions:plan.maxSessions,maxUsedPercent:plan.maxUsedPercent},
  limitations:['Small authored development panel; not an independent holdout or production accuracy estimate.',
   'Both variants use the same verifier and occurrence-aware deduplication; only the additional search differs.',
   'Source/contract labels need explicit adjudication; keywords never assign correctness.',
   'One stochastic pass per input; no statistical or isolated general accuracy claim.',
   'Currency cost is unknown. Subscription allowance snapshots and raw receipts remain private.']};
 for(const variant of ['baseline','additional']){
  const normalized=normalizedRun(plan,run,corpus,variant),labelFile=path.join(out,variant+'-labels.json');
  if(!fs.existsSync(labelFile))writeJson(labelFile,labelTemplate(normalized,corpus));
  const labels=read(labelFile),scored=score(normalized,corpus,labels);
  writeJson(path.join(out,variant+'-run.json'),normalized);writeJson(path.join(out,variant+'-report.json'),scored);
  report.variants[variant]={...scored.overall,attempted:normalized.results.filter(row=>row.status!=='unattempted').length,
   unattempted:normalized.results.filter(row=>row.status==='unattempted').length,
   additionalCandidates:normalized.results.reduce((n,row)=>n+(row.additionalReview?.addedCandidates??0),0),
   candidatesRejectedByVerifier:normalized.results.reduce((n,row)=>n+(row.verification?.rejected??0),0)};
 }
 const journal=read(path.join(source,'codex-sessions.private.json'));
 report.sessions=journal.sessions.length;
 report.usage=journal.sessions.flatMap(row=>row.usage??[]).reduce((total,item)=>({inputTokens:total.inputTokens+(item.inputTokens??0),outputTokens:total.outputTokens+(item.outputTokens??0)}),{inputTokens:0,outputTokens:0});
 writeJson(path.join(out,'comparison.json'),report);return report;
}
if(require.main===module){const [source,out]=process.argv.slice(2);if(!source||!out)throw Error('Require private run directory and report directory');
 console.log(JSON.stringify(exportReport(path.resolve(source),path.resolve(out)),null,2));}
module.exports={normalizedRun,exportReport};
