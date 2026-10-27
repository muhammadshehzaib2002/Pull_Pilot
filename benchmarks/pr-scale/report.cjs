'use strict';
const fs=require('node:fs');const path=require('node:path');
const {sha,read,writeJson,getObject,cliArgs}=require('./common.cjs');const {validateLock}=require('./freeze.cjs');
const findingKey=(run,result,index)=>sha([run.id,result.caseId,result.variant,index,result.findings[index]]).slice(0,24);
function validateRun(lock,run){
 validateLock(lock);if(run.cohort.datasetSha256!==lock.datasetSha256||sha(run.cohort)!==run.cohortHash)throw new Error('Run/dataset cohort mismatch');
 const ids=new Set(lock.cases.map(c=>c.id)),planned=new Set();
 for(const item of run.planned){const key=item.caseId+':'+item.variant;if(!ids.has(item.caseId)||!['baseline','investigation'].includes(item.variant)||planned.has(key))throw new Error('Invalid planned trials');planned.add(key);}
 const seen=new Set();for(const result of run.results){const key=result.caseId+':'+result.variant;if(!planned.has(key)||seen.has(key)||!Array.isArray(result.findings)||!Array.isArray(result.usage))throw new Error('Invalid or duplicate result');seen.add(key);}
 return run;
}
function judgePacket(lock,run,store){
 validateRun(lock,run);const mapping=[];const records=run.results.map(result=>{
  const item=lock.cases.find(c=>c.id===result.caseId),snapshot=getObject(store,item.snapshotSha256);
  const blindId=sha([run.id,result.caseId,result.variant]).slice(0,24);
  const findings=result.findings.map((finding,index)=>({id:findingKey(run,result,index),path:finding.filePath,line:finding.lineNumber,severity:finding.priority,issue:finding.issue,suggestedFix:finding.suggestion}));
  mapping.push({blindId,caseId:result.caseId,variant:result.variant,status:result.status,findingIds:findings.map(f=>f.id)});
  return {blindId,language:item.language,diff:snapshot.diff,source:snapshot.contents,sourceAvailability:snapshot.availability,findings};
 }).sort((a,b)=>a.blindId.localeCompare(b.blindId));
 return {packet:{schemaVersion:1,instructions:'Review the original change and source first. Record independent defects even when findings are empty. Judge concrete trigger, cause, consequence and remedy. Tool identity and variant are withheld. Sign decisions independently, then resolve disagreements. This packet is not proof independent review occurred.',records},mapping:{runId:run.id,cohortHash:run.cohortHash,records:mapping},
 labels:{schemaVersion:1,runId:run.id,cohortHash:run.cohortHash,reviewers:[],blinded:false,truth:[...new Set(run.planned.map(p=>p.caseId))].map(caseId=>({caseId,complete:false,reviewedBy:[],bugs:[]})),judgments:run.results.flatMap(r=>r.findings.map((_,i)=>({findingId:findingKey(run,r,i),verdict:'pending',reviewedBy:[],rationale:''})))}};
}
function score(lock,run,labels=null){
 validateRun(lock,run);const caseIds=new Set(run.planned.map(p=>p.caseId));const records=new Map(run.results.flatMap(r=>r.findings.map((f,i)=>[findingKey(run,r,i),{result:r,finding:f}])));
 const truths=new Map(),judgments=new Map();const allowed=new Set(['pending','tp','fp','duplicate','additional-tp','non-bug']);
 if(labels){
  if(labels.runId!==run.id||labels.cohortHash!==run.cohortHash||!Array.isArray(labels.reviewers)||labels.reviewers.some(id=>typeof id!=='string'||!id.trim())||new Set(labels.reviewers).size!==labels.reviewers.length)throw new Error('Label cohort or reviewers invalid');
  const reviewed=people=>Array.isArray(people)&&new Set(people).size>=2&&people.every(id=>labels.reviewers.includes(id));
  for(const truth of labels.truth??[]){
   if(!caseIds.has(truth.caseId)||truths.has(truth.caseId)||!Array.isArray(truth.bugs)||typeof truth.complete!=='boolean')throw new Error('Invalid truth record');
   if((truth.complete||truth.bugs.length)&&!reviewed(truth.reviewedBy))throw new Error('Ground truth needs two named reviewers');
   if(new Set(truth.bugs.map(b=>b.id)).size!==truth.bugs.length||truth.bugs.some(b=>typeof b.id!=='string'||!b.id||typeof b.path!=='string'||!Number.isSafeInteger(b.line)||b.line<1||!b.trigger?.trim()||!b.evidence?.trim()))throw new Error('Ground truth needs supported bug identities and evidence');
   truths.set(truth.caseId,truth);
  }
  for(const item of labels.judgments??[]){
   const record=records.get(item.findingId);if(!record||judgments.has(item.findingId)||!allowed.has(item.verdict))throw new Error('Unknown or duplicate finding judgment');
   if(item.verdict!=='pending'&&(!reviewed(item.reviewedBy)||!item.rationale?.trim()))throw new Error('Judgment needs two reviewers and rationale');
   if(['tp','duplicate'].includes(item.verdict)&&!truths.get(record.result.caseId)?.bugs.some(b=>b.id===item.bugId))throw new Error('Judgment must reference a verified bug in the same PR');
   judgments.set(item.findingId,item);
  }
 }
 const eligible=run.qualityEligible===true&&['live','subscription'].includes(run.cohort.mode)&&run.results.every(r=>r.simulated===false);
 const independentDeclared=Boolean(labels?.blinded&&labels.reviewers?.length>=2);
 function aggregate(planned){
  const results=planned.map(p=>run.results.find(r=>r.caseId===p.caseId&&r.variant===p.variant)).filter(Boolean);
  let tp=0,additional=0,fp=0,duplicates=0,nonBug=0,pending=0;const detected=new Set();
  for(const result of results)for(let i=0;i<result.findings.length;i++){
   const judgment=judgments.get(findingKey(run,result,i));if(!judgment||judgment.verdict==='pending'){pending++;continue;}
   const key=result.caseId+':'+result.variant+':'+judgment.bugId;
   if(judgment.verdict==='tp'){if(detected.has(key))duplicates++;else{tp++;detected.add(key);}}
   else if(judgment.verdict==='additional-tp')additional++;else if(judgment.verdict==='fp')fp++;else if(judgment.verdict==='duplicate')duplicates++;else nonBug++;
  }
  for(const result of results)for(let i=0;i<result.findings.length;i++){
   const j=judgments.get(findingKey(run,result,i));if(j?.verdict==='duplicate'&&!detected.has(result.caseId+':'+result.variant+':'+j.bugId))throw new Error('Duplicate has no confirmed first detection');
  }
  const allTruth=planned.every(p=>truths.get(p.caseId)?.complete===true);
  const known=planned.reduce((n,p)=>n+(truths.get(p.caseId)?.bugs.length??0),0);
  const attemptedAll=results.length===planned.length,judged=pending===0&&attemptedAll;
  const usage=results.flatMap(r=>r.usage),usageComplete=results.length>0&&results.every(r=>r.usage.length>0)&&usage.every(u=>Number.isSafeInteger(u.inputTokens)&&u.inputTokens>=0&&Number.isSafeInteger(u.outputTokens)&&u.outputTokens>=0);
  const judgedTotal=tp+additional+fp;
  const costs=results.map(r=>r.costUsd);const elapsed=results.map(r=>r.durationMs).filter(Number.isFinite).sort((a,b)=>a-b);
  return {planned:planned.length,recorded:results.length,unattempted:planned.length-results.length,complete:results.filter(r=>r.status==='COMPLETE').length,partial:results.filter(r=>r.status==='PARTIAL').length,
   failedOrUnconfirmed:results.filter(r=>['ERROR','UNCONFIRMED','STARTED'].includes(r.status)).length,budgetStopped:results.filter(r=>r.status==='BUDGET_STOP').length,skipped:results.filter(r=>r.status==='SKIPPED').length,
   verifiedTruthPRs:[...new Set(planned.map(p=>p.caseId))].filter(id=>truths.get(id)?.complete).length,
   knownBugOpportunities:allTruth?known:null,knownBugsDetected:detected.size,trueComments:tp,additionalTrueComments:additional,falseComments:fp,duplicateComments:duplicates,nonBugComments:nonBug,pendingComments:pending,
   precision:eligible&&independentDeclared&&judged&&judgedTotal?(tp+additional)/judgedTotal:null,
   precisionWithDuplicateNoise:eligible&&independentDeclared&&judged&&judgedTotal+duplicates?(tp+additional)/(judgedTotal+duplicates):null,
   knownBugRecall:eligible&&independentDeclared&&judged&&allTruth&&known?detected.size/known:null,
   inputTokens:usageComplete?usage.reduce((n,u)=>n+u.inputTokens,0):null,outputTokens:usageComplete?usage.reduce((n,u)=>n+u.outputTokens,0):null,
   costUsd:costs.length&&costs.every(c=>Number.isFinite(c)&&c>=0)?costs.reduce((a,b)=>a+b,0):null,
   medianMs:elapsed.length?elapsed[Math.floor((elapsed.length-1)*.5)]:null,p95Ms:elapsed.length?elapsed[Math.ceil(elapsed.length*.95)-1]:null};
 }
 const variants=Object.fromEntries(['baseline','investigation'].map(v=>[v,aggregate(run.planned.filter(p=>p.variant===v))]));
 const languages=[...new Set(run.planned.map(p=>p.language))];
 const pairedPRs=[...caseIds].filter(id=>['baseline','investigation'].every(v=>run.results.some(r=>r.caseId===id&&r.variant===v&&r.status==='COMPLETE'))).length;
 let confidenceInterval=null;
 if(variants.baseline.knownBugRecall!==null&&variants.investigation.knownBugRecall!==null){
  const rows=[...caseIds].map(id=>({bugs:truths.get(id).bugs.length,...Object.fromEntries(['baseline','investigation'].map(variant=>{
   const detected=new Set();const result=run.results.find(r=>r.caseId===id&&r.variant===variant);
   result.findings.forEach((_,i)=>{const j=judgments.get(findingKey(run,result,i));if(j?.verdict==='tp')detected.add(j.bugId);});return [variant,detected.size];
  }))}));
  let seed=parseInt(sha([run.cohortHash,'pr-bootstrap-v1']).slice(0,8),16)||1;
  const deltas=[];for(let sample=0;sample<2000;sample++){
   let bugs=0,left=0,right=0;
   for(let i=0;i<rows.length;i++){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;const row=rows[(seed>>>0)%rows.length];bugs+=row.bugs;left+=row.baseline;right+=row.investigation;}
   if(bugs)deltas.push((right-left)/bugs);
  }
  deltas.sort((a,b)=>a-b);if(deltas.length)confidenceInterval={metric:'investigation minus baseline known-bug recall',unit:'PR',method:'seeded paired bootstrap',level:.95,samples:deltas.length,
   lower:deltas[Math.floor((deltas.length-1)*.025)],upper:deltas[Math.ceil((deltas.length-1)*.975)]};
 }
 return {schemaVersion:1,runId:run.id,datasetSha256:lock.datasetSha256,qualityEligible:eligible,independentReviewDeclared:independentDeclared,
  note:'Labels attest review; software cannot verify reviewer independence. Unknown truth/cost/tokens remain null. Failed reviews remain in known-bug opportunity denominators when truth is complete. Mock runs never establish accuracy.',
  dataset:{target:lock.target,frozen:lock.cases.length,complete:lock.complete},pairedPRs,variants,
  byLanguage:Object.fromEntries(languages.map(l=>[l,Object.fromEntries(['baseline','investigation'].map(v=>[v,aggregate(run.planned.filter(p=>p.variant===v&&p.language===l))]))])),
  confidenceInterval,confidenceIntervalReason:confidenceInterval?null:'Requires fully attempted live pairs, declared independent adjudication and verified ground truth.'};
}
function markdown(report){const fmt=v=>v===null?'unavailable':String(v);return `# Paired PR benchmark\n\n${report.qualityEligible?'Live cohort; inspect adjudication and coverage before interpreting quality.':'**NO AI QUALITY EVIDENCE: plan/mock workflow only.**'}\n\nFrozen inputs: ${report.dataset.frozen}/${report.dataset.target}. Complete pairs: ${report.pairedPRs}.\n\n| Metric | Baseline | Investigation |\n| --- | --- | --- |\n`+['planned','recorded','unattempted','complete','partial','failedOrUnconfirmed','pendingComments','precision','knownBugRecall','inputTokens','outputTokens','costUsd','medianMs','p95Ms'].map(key=>`| ${key} | ${fmt(report.variants.baseline[key])} | ${fmt(report.variants.investigation[key])} |`).join('\n')+`\n\n${report.note}\n\nConfidence intervals: ${report.confidenceInterval?JSON.stringify(report.confidenceInterval):report.confidenceIntervalReason}\n`;}
function main(){const opts=cliArgs(process.argv.slice(2),['lock','run','labels','store','out']);if(!opts.lock||!opts.run||!opts.out)throw new Error('Require --lock, --run and --out');
 const lock=read(opts.lock),run=read(opts.run);fs.mkdirSync(opts.out,{recursive:true});const report=score(lock,run,opts.labels?read(opts.labels):null);writeJson(path.join(opts.out,'report.json'),report);fs.writeFileSync(path.join(opts.out,'report.md'),markdown(report));
 if(opts.store){const packet=judgePacket(lock,run,opts.store);writeJson(path.join(opts.out,'judge-packet.json'),packet.packet);writeJson(path.join(opts.out,'mapping.private.json'),packet.mapping);if(!fs.existsSync(path.join(opts.out,'labels.json')))writeJson(path.join(opts.out,'labels.json'),packet.labels);}
 console.log(JSON.stringify({qualityEligible:report.qualityEligible,pairedPRs:report.pairedPRs,variants:report.variants}));}
if(require.main===module){try{main();}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={score,judgePacket,markdown,findingKey,validateRun};
