'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {sha}=require('./common.cjs');const {score,findingKey}=require('./report.cjs');
function fixture(){
 const data={schemaVersion:1,target:1000,complete:false,cases:[{id:'one',language:'Python'},{id:'two',language:'Go'}]};const lock={...data,datasetSha256:sha(data)};
 const cohort={mode:'live',datasetSha256:lock.datasetSha256};const planned=lock.cases.flatMap(c=>['baseline','investigation'].map(variant=>({caseId:c.id,variant,language:c.language})));
 const finding={filePath:'a.py',lineNumber:1,priority:'HIGH',issue:'Confirmed bug',suggestion:'Fix bug'};
 const run={id:'run',cohort,cohortHash:sha(cohort),qualityEligible:true,planned,results:planned.map((p,i)=>({...p,status:i===3?'ERROR':'COMPLETE',simulated:false,usage:[],costUsd:null,durationMs:10,findings:i===1?[finding]:[]}))};
 const labels={runId:run.id,cohortHash:run.cohortHash,reviewers:['human-a','human-b'],blinded:true,truth:lock.cases.map(c=>({caseId:c.id,complete:true,reviewedBy:['human-a','human-b'],bugs:[{id:'bug',path:'a.py',line:1,trigger:'Supported request',evidence:'Code and regression test'}]})),judgments:[{findingId:findingKey(run,run.results[1],0),verdict:'tp',bugId:'bug',reviewedBy:['human-a','human-b'],rationale:'Confirmed with test'}]};
 return {lock,run,labels};
}
test('reports verified known-bug recall by variant and retains failed cases in denominator',()=>{
 const f=fixture(),report=score(f.lock,f.run,f.labels);assert.equal(report.variants.investigation.knownBugRecall,.5);assert.equal(report.variants.investigation.failedOrUnconfirmed,1);assert.equal(report.variants.baseline.precision,null);assert.equal(report.variants.investigation.inputTokens,null);assert.equal(report.variants.investigation.costUsd,null);assert.equal(report.dataset.frozen,2);
 assert.equal(report.confidenceInterval.unit,'PR');assert.deepEqual(score(f.lock,f.run,f.labels).confidenceInterval,report.confidenceInterval);
});
test('unknown truth and pending judgments withhold scores; mocks cannot claim accuracy',()=>{
 const f=fixture();assert.equal(score(f.lock,f.run).variants.investigation.knownBugRecall,null);
 f.run.qualityEligible=false;f.run.cohort.mode='mock';f.run.cohortHash=sha(f.run.cohort);f.labels.cohortHash=f.run.cohortHash;
 const report=score(f.lock,f.run,f.labels);assert.equal(report.qualityEligible,false);assert.equal(report.variants.investigation.precision,null);
});
test('rejects foreign, duplicate and unsupported judgments and misleading cohort identities',()=>{
 const f=fixture();f.labels.judgments.push({...f.labels.judgments[0]});assert.throws(()=>score(f.lock,f.run,f.labels),/duplicate/);
 f.labels.judgments.pop();f.labels.judgments[0].reviewedBy=['human-a'];assert.throws(()=>score(f.lock,f.run,f.labels),/two reviewers/);
 f.run.cohortHash='wrong';assert.throws(()=>score(f.lock,f.run),/cohort/);
});
test('unattempted trials stay visible and prevent final accuracy claims',()=>{
 const f=fixture();f.run.results.pop();const report=score(f.lock,f.run,f.labels);assert.equal(report.variants.investigation.unattempted,1);assert.equal(report.variants.investigation.knownBugRecall,null);
});
