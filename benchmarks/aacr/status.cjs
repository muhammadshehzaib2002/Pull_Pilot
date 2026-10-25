'use strict';
const fs=require('node:fs'),path=require('node:path');
const {read,sha,getObject,writeJson,cliArgs}=require('../pr-scale/common.cjs');
const {spendBound,resultSpendBound}=require('../pr-scale/spend-bound.cjs');
function buildStatus({dataset,manifest,lock,runs,store}){
 const seen=new Set(),models={},trials=[],candidates=[];
 for(const run of runs){
  if(sha(run.cohort)!==run.cohortHash)throw Error('Run cohort mismatch');
  const model=run.cohort.providerName+':'+run.cohort.model;
  const group=models[model]??={runs:[],recordedTrials:0,recordedPRs:[],statuses:{},reasons:{},observedUsageResponses:0,reportedInputTokens:null,reportedOutputTokens:null,reportedTokenPriceUpperBoundUsd:null,entireRunPriceUpperBoundUsd:0,candidateReports:0,precision:null,recall:null,f1:null};
  group.runs.push({id:run.id,cohortHash:run.cohortHash,artifactSha256:sha(run),status:run.status,stopReason:run.stopReason??null});
  for(const result of run.results){
   const key=sha([model,result.caseId,result.variant,result.snapshotSha256]);if(seen.has(key))throw Error('Overlapping trials: supply the latest authoritative continuation, not its parent as well');seen.add(key);
   const item=dataset.instances.find(i=>i.id===result.caseId);if(!item)throw Error('Unknown dataset case');
   const old=getObject(store,result.snapshotSha256),current=lock.cases.find(c=>c.id===result.caseId),now=current?getObject(store,current.snapshotSha256):null;
   const matchesCurrentInput=Boolean(now&&now.headSha===old.headSha&&now.diffSha256===old.diffSha256);
   group.recordedTrials++;if(!group.recordedPRs.includes(result.caseId))group.recordedPRs.push(result.caseId);
   group.statuses[result.status]=(group.statuses[result.status]??0)+1;
   if(result.reason)group.reasons[result.reason]=(group.reasons[result.reason]??0)+1;
   group.observedUsageResponses+=result.usage.length;
   for(const usage of result.usage){if(Number.isSafeInteger(usage.inputTokens))group.reportedInputTokens=(group.reportedInputTokens??0)+usage.inputTokens;if(Number.isSafeInteger(usage.outputTokens))group.reportedOutputTokens=(group.reportedOutputTokens??0)+usage.outputTokens;}
   const reported=spendBound(result.usage,run.cohort.pricing);if(reported!==null)group.reportedTokenPriceUpperBoundUsd=(group.reportedTokenPriceUpperBoundUsd??0)+reported;
   const entire=resultSpendBound(result,run.cohort.pricing);if(entire===null)group.entireRunPriceUpperBoundUsd=null;else if(group.entireRunPriceUpperBoundUsd!==null)group.entireRunPriceUpperBoundUsd+=entire;
   group.candidateReports+=result.findings.length;
   trials.push({model,caseId:result.caseId,variant:result.variant,status:result.status,reason:result.reason??null,httpStatus:result.httpStatus??null,matchesCurrentInput,snapshotSha256:result.snapshotSha256,candidateReports:result.findings.length,
    usage:result.usage.map(({provider,model,inputTokens,outputTokens,cachedInputTokens,cacheWriteTokens})=>({provider,model,inputTokens,outputTokens,cachedInputTokens,cacheWriteTokens}))});
   for(const finding of result.findings)candidates.push({model,variant:result.variant,repository:item.repository,prUrl:item.url,headSha:item.headSha,
    file:finding.filePath,line:finding.lineNumber,severity:finding.priority,issue:finding.issue,suggestedFix:finding.suggestion,verification:'UNADJUDICATED',matchesCurrentInput});
  }
 }
 const coverage=dataset.instances.map(item=>{const source=manifest.cases.find(c=>c.id===item.id);return {caseId:item.id,repository:item.repository,prNumber:item.prNumber,language:item.language,inputStatus:source?.status??'PENDING',inputReason:source?.reason??null,
  reviews:Object.fromEntries(Object.keys(models).map(model=>[model,Object.fromEntries(['baseline','investigation'].map(variant=>[variant,trials.find(t=>t.model===model&&t.caseId===item.id&&t.variant===variant&&t.matchesCurrentInput)?.status??(source?.status==='FROZEN'?'PENDING':'UNAVAILABLE')]))]))};});
 return {schemaVersion:1,status:'PARTIAL_PROVIDER_LIMITS_NO_FINAL_QUALITY_SCORE',upstream:dataset.upstream,dataset:dataset.summary,preparation:manifest.summary,
  preparedDatasetSha256:lock.datasetSha256,models,trials,coverage,candidates,
  limitations:['Provider runs are separate; no combined accuracy score.','Candidate reports are not confirmed defects and can overlap across review modes.','Output limits, failed requests, unavailable source and pending trials remain visible.','Reported token-price bounds are not invoices; unknown charges remain unknown.','Original two-PR smoke and accounting continuations span different orchestration cohorts.','Precision/recall/F1 require verified reference matching and category/denominator alignment.']};
}
function markdown(value){
 const rows=Object.entries(value.models).map(([model,r])=>`| ${model} | ${r.recordedPRs.length} | ${r.recordedTrials} | ${r.observedUsageResponses} | ${r.candidateReports} | ${Object.entries(r.reasons).map(([k,n])=>k+' ('+n+')').join(', ')||'none'} |`).join('\n');
 const usage=Object.entries(value.models).map(([model,r])=>`${model}: ${r.reportedInputTokens??'unknown'} reported input tokens, ${r.reportedOutputTokens??'unknown'} reported output tokens; reported-token price bound ${r.reportedTokenPriceUpperBoundUsd===null?'unavailable':'$'+r.reportedTokenPriceUpperBoundUsd.toFixed(4)}. Whole-run billing ${r.entireRunPriceUpperBoundUsd===null?'remains unconfirmed':'has a separate conservative bound, not an invoice'}.`).join('\n\n');
 return `# PullPilot on AACR-Bench: partial live run\n\nThe pinned evaluation file contains **${value.dataset.actualPRs} PRs**, ${value.dataset.repositories} repositories, ${value.dataset.languages.length} languages and ${value.dataset.referenceComments} reference comments. Upstream advertises 200 PRs.\n\nPrepared source: **${value.preparation.frozen}/${value.preparation.total}**. Unavailable: ${value.preparation.errors}; pending: ${value.preparation.pending}.\n\n| Model | PRs attempted | Trials | Metered responses | Candidate reports | Recorded failures |\n| --- | --- | --- | --- | --- | --- |\n${rows}\n\n**No final accuracy score is available.** Recorded failures were preserved and not automatically repeated. Candidate reports require adjudication; they are not a count of confirmed unique bugs. Inspect the failure reasons in the table and JSON before interpreting coverage.\n\n${usage}\n\nThe user-approved dollar amounts are stopping thresholds/reservations, not amounts charged. No bank details, billing balances or provider invoices were accessed. API usage is associated with the accounts behind the existing benchmark credentials. Free-tier versus paid billing was not verified.\n\nSee evaluation-status.v1.json for every PR's source/review coverage and candidate findings. See README.md for pinned import, preparation, model and resume commands.\n\n${value.limitations.map(x=>'- '+x).join('\n')}\n`;
}
function main(){const opts=cliArgs(process.argv.slice(2),['store','runs','out']);if(!opts.runs||!opts.out)throw Error('Require --runs comma-separated-authoritative-run-files and --out output-directory');const store=path.resolve(opts.store??'.benchmark-datasets/aacr');
 const value=buildStatus({dataset:read(path.join(store,'dataset.json')),manifest:read(path.join(store,'preparation.json')),lock:read(path.join(store,'lock.json')),runs:opts.runs.split(',').map(read),store});
 fs.mkdirSync(opts.out,{recursive:true});writeJson(path.join(opts.out,'evaluation-status.v1.json'),value);fs.writeFileSync(path.join(opts.out,'evaluation-status.v1.md'),markdown(value));
 console.log(JSON.stringify({preparation:value.preparation,models:Object.fromEntries(Object.entries(value.models).map(([model,r])=>[model,{trials:r.recordedTrials,prs:r.recordedPRs.length,candidateReports:r.candidateReports}]))},null,2));}
if(require.main===module)try{main();}catch(error){console.error(error.message);process.exitCode=1;}
module.exports={buildStatus,markdown};
