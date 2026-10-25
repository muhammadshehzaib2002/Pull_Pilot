'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {installGeminiSpendGuard}=require('./gemini-spend-guard.cjs');
function fixture({remainingUsd=1.1,generate}={}){
 let calls=0;const saved=[];
 const provider={aiClient:{getGenerativeModel:()=>({generateContent:async()=>{calls++;if(generate)return generate();return {response:{usageMetadata:{promptTokenCount:100,totalTokenCount:150}}};}})}};
 const guard=installGeminiSpendGuard(provider,{model:'flash',rates:{models:{'GEMINI:flash':{inputPerMillion:1,outputPerMillion:2}}},maximumRequestUsd:1,maximumOutputTokens:8192,remainingUsd,
  save:value=>saved.push(value),fail:()=>Error('guard stopped')});
 return {guard,saved,calls:()=>calls,model:()=>provider.aiClient.getGenerativeModel({model:'flash',generationConfig:{maxOutputTokens:8192}}),provider};
}
test('each investigation turn reserves before generation then releases unused allowance after metering',async()=>{
 const f=fixture(),model=f.model();for(let i=0;i<3;i++)await model.generateContent({contents:[]});
 assert.equal(f.calls(),3);assert.equal(f.saved[1].requests[0].state,'RESERVED');
 assert.equal(f.guard.ledger.requests.every(r=>r.state==='METERED'),true);assert.ok(Math.abs(f.guard.total()-.0006)<1e-10);
});
test('insufficient allowance stops before any model call, while unknown usage keeps the reservation',async()=>{
 const low=fixture({remainingUsd:.9});await assert.rejects(low.model().generateContent('source'),/guard stopped/);assert.equal(low.calls(),0);assert.equal(low.guard.ledger.status,'SPEND_RESERVATION');
 const unknown=fixture({generate:()=>{throw Object.assign(Error('upstream'),{status:429});}});
 await assert.rejects(unknown.model().generateContent('source'),/upstream/);assert.equal(unknown.guard.total(),1);
 await assert.rejects(unknown.model().generateContent('source'),/guard stopped/);assert.equal(unknown.calls(),1);
 const missing=fixture({generate:()=>({response:{}})});await assert.rejects(missing.model().generateContent('source'),/guard stopped/);assert.equal(missing.guard.total(),1);
});
test('changing model/output limits or adding billable server tools cannot bypass the allowance',async()=>{
 const f=fixture();for(const params of [{model:'other',generationConfig:{maxOutputTokens:8192}},{model:'flash',generationConfig:{maxOutputTokens:9000}},
  {model:'flash',generationConfig:{maxOutputTokens:8192},tools:[{googleSearch:{}}]}])assert.throws(()=>f.provider.aiClient.getGenerativeModel(params),/guard stopped/);
 await assert.rejects(f.model().generateContent({contents:[],generationConfig:{maxOutputTokens:9999}}),/guard stopped/);assert.equal(f.calls(),0);
});
