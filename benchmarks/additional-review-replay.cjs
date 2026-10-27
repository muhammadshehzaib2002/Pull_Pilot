'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {inputFor,ensureBuilt,implementationHash}=require('./run.cjs');
const {sha,corpusHash}=require('./lib.cjs');
const {writeJson}=require('./artifact-store.cjs');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
async function replay(source){
 ensureBuilt();const plan=read(path.join(source,'plan.private.json')),run=read(path.join(source,'run.private.json')),corpus=read(path.join(source,'corpus.private.json'));
 assert.equal(run.status,'FINISHED');assert.equal(run.planSha256,sha(plan));assert.equal(corpusHash(corpus),plan.corpusSha256);
 const {BaseAiProvider}=require('../apps/backend/dist/services/ai/providers/base.provider.js');
 const provider=new class extends BaseAiProvider{
  async completeJson(){throw Error('Offline replay attempted an uncheckpointed model request');}
  async analyzeCode(diff,rules,context,options){const request=this.prepareReview('CODEX_PLAN',diff,rules,context,options,4096);
   return this.verifiedReviewResponse('CODEX_PLAN',await this.reviewDraft(request,options),diff,context,request,options);}
 }('');
 let trials=0;
 for(const [index,row]of run.results.entries()){
  assert.equal(row.status,'COMPLETE');const item=corpus.cases.find(item=>item.id===row.caseId),input=inputFor(item);assert.equal(sha(input),row.inputSha256);
  const findings=await provider.analyzeCode(input.diff,input.customRules,input.context,{verifyFindings:true,checkAdditionalFindings:row.variant==='additional',
   checkpoint:async step=>{if(!['DRAFT','ADDITIONAL','VERIFY'].includes(step))throw Error('Unknown receipt');return read(path.join(source,`receipt-${index+1}-${step}.private.json`));}});
  assert.deepEqual(findings,row.findings);trials++;
 }
 const report={schemaVersion:1,livePlanSha256:sha(plan),liveImplementationSha256:plan.implementationSha256,
  replayImplementationSha256:implementationHash(),trials,identicalFindings:true,modelRequests:0,
  limitation:'Reuses frozen model outputs; confirms final transport/dedupe behavior, not another live accuracy measurement.'};
 writeJson(path.join(source,'offline-replay.json'),report);return report;
}
if(require.main===module)replay(path.resolve(process.argv[2])).then(row=>console.log(JSON.stringify(row))).catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={replay};
