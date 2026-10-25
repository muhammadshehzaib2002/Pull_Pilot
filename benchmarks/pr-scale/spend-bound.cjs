'use strict';
/** Conservative STANDARD token-price bound, never an observed invoice. Missing
 * cache counts receive no discount. Unknown input/output/cache-write usage cannot
 * be bounded. No external billable tools or persistent cache writes are enabled. */
function spendBound(usage,rates){
 if(!usage.length||!rates)return null;
 let value=0;for(const item of usage){
  const rate=rates.models?.[`${item.provider}:${item.model}`];
  if(!rate||![rate.inputPerMillion,rate.outputPerMillion].every(n=>Number.isFinite(n)&&n>=0)
   ||![item.inputTokens,item.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)||item.cacheWriteTokens!==0)return null;
  const inputRate=Math.max(rate.inputPerMillion,rate.cachedInputPerMillion??rate.inputPerMillion);
  if(!Number.isFinite(inputRate)||inputRate<0)return null;
  value+=(item.inputTokens*inputRate+item.outputTokens*rate.outputPerMillion)/1000000;
 }return value;
}
function confirmedRequests(result){
 if(!Array.isArray(result.groups)||!Array.isArray(result.usage))return null;
 if(!result.groups.length)return !result.usage.length&&['ERROR','SKIPPED','BUDGET_STOP'].includes(result.status)?0:null;
 let completed=0;
 for(const [index,group] of result.groups.entries()){
  if(group.status==='COMPLETE'&&Number.isSafeInteger(group.requests)&&group.requests>0){completed+=group.requests;continue;}
  // Gemini records usage BEFORE checking response termination/JSON. These
  // response-level failures stop the turn immediately, unlike an unconfirmed
  // network failure. Keep the ERROR; only reconcile its observed paid responses.
  const observed=result.usage.length-completed;
  if(index===result.groups.length-1&&group.status==='DISPATCH_RESERVED'&&result.status==='ERROR'
   &&['ai-response-truncated','ai-response-blocked','ai-invalid-response'].includes(result.reason)
   &&result.usage.every(u=>u.provider==='GEMINI')&&Number.isSafeInteger(group.reservation)&&observed>0&&observed<=group.reservation)return result.usage.length;
  return null;
 }
 return completed===result.usage.length?completed:null;
}
function resultSpendBound(result,rates){
 const requests=confirmedRequests(result);if(requests===null)return null;if(requests===0)return 0;
 return spendBound(result.usage,rates);
}
module.exports={spendBound,resultSpendBound,confirmedRequests};
