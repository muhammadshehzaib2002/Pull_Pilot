'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {spendBound,resultSpendBound}=require('./spend-bound.cjs');const {estimateCost}=require('../lib.cjs');
const rates={models:{'GEMINI:gemini-2.5-flash':{inputPerMillion:.3,outputPerMillion:2.5,cachedInputPerMillion:.03}}};
const usage=()=>({provider:'GEMINI',model:'gemini-2.5-flash',inputTokens:19488,outputTokens:948,cachedInputTokens:null,cacheWriteTokens:0});
test('missing cache count keeps invoice estimate unknown but bounds spend at full input price',()=>{
 const item=usage();assert.equal(estimateCost([item],rates),null);assert.equal(spendBound([item],rates),.0082164);assert.equal(item.cachedInputTokens,null);
 assert.ok(spendBound([{...item,cachedInputTokens:10000}],rates)>=estimateCost([{...item,cachedInputTokens:10000}],rates));
});
test('unconfirmed requests or missing per-request usage cannot evade the stopping threshold',()=>{
 const result={groups:[{status:'COMPLETE',requests:1}],usage:[usage()]};assert.equal(resultSpendBound(result,rates),.0082164);
 result.groups.push({status:'DISPATCH_RESERVED',reservation:5});assert.equal(resultSpendBound(result,rates),null);
 result.groups=[{status:'COMPLETE',requests:2}];assert.equal(resultSpendBound(result,rates),null);
});
test('unknown billed input/output, cache creation or rates still stop spending',()=>{
 for(const item of [{...usage(),inputTokens:null},{...usage(),outputTokens:null},{...usage(),cacheWriteTokens:null},{...usage(),cacheWriteTokens:1}])assert.equal(spendBound([item],rates),null);
 assert.equal(spendBound([usage()],{models:{}}),null);assert.equal(spendBound([],rates),null);
});
test('Gemini truncated responses are priced from usage without treating failed delivery as success',()=>{
 const result={status:'ERROR',reason:'ai-response-truncated',groups:[{status:'DISPATCH_RESERVED',reservation:5}],usage:[usage()]};
 assert.equal(resultSpendBound(result,rates),.0082164);assert.equal(result.status,'ERROR');
 assert.equal(resultSpendBound({...result,reason:'ai-request-unconfirmed'},rates),null);
 assert.equal(resultSpendBound({...result,usage:[{...usage(),provider:'OPENAI'}]},rates),null);
 assert.equal(resultSpendBound({status:'ERROR',groups:[],usage:[]},rates),0);
});
