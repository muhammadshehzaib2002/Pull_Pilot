'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {normalizedRun}=require('./additional-review-report.cjs');
const {buildPanel}=require('./multi-defect-panel.cjs');
const {sha,corpusHash,labelTemplate,score}=require('./lib.cjs');
test('reporting retains unattempted bug cases in the denominator and leaves currency unknown',()=>{
 const corpus=buildPanel(),selected=corpus.cases.filter(item=>item.variant==='bug').slice(0,2);
 const plan={corpusSha256:corpusHash(corpus),trials:selected.map(item=>({caseId:item.id,variant:'baseline',inputSha256:sha(item.diff)}))};
 const run={status:'STOPPED',planSha256:sha(plan),results:[{...plan.trials[0],status:'COMPLETE',findings:[],durationMs:100,usage:[]}]};
 const normalized=normalizedRun(plan,run,corpus,'baseline');
 assert.deepEqual(normalized.results.map(row=>row.status),['ok','unattempted']);
 assert.equal(normalized.results[1].costUsd,null);
 const report=score(normalized,corpus,labelTemplate(normalized,corpus)).overall;
 assert.equal(report.knownBugs,4);assert.equal(report.failures,1);assert.equal(report.detectedBugs,0);
});
test('unfinished, swapped or duplicated pilot results cannot become a scored completed comparison',()=>{
 const corpus=buildPanel(),plan={corpusSha256:corpusHash(corpus),trials:[{caseId:corpus.cases[0].id,variant:'baseline',inputSha256:'fixed'}]};
 const row={...plan.trials[0],status:'COMPLETE',findings:[]};
 const run={status:'FINISHED',planSha256:sha(plan),results:[row]};
 assert.throws(()=>normalizedRun(plan,{...run,status:'RUNNING'},corpus,'baseline'));
 assert.throws(()=>normalizedRun(plan,{...run,planSha256:'wrong'},corpus,'baseline'));
 assert.throws(()=>normalizedRun(plan,{...run,results:[row,row]},corpus,'baseline'));
 assert.throws(()=>normalizedRun(plan,{...run,results:[{...row,inputSha256:'wrong'}]},corpus,'baseline'));
});
