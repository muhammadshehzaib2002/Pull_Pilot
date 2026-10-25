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
function resultSpendBound(result,rates){
 if(!Array.isArray(result.groups)||result.groups.some(g=>g.status!=='COMPLETE'||!Number.isSafeInteger(g.requests)||g.requests<1)
  ||result.usage.length!==result.groups.reduce((n,g)=>n+g.requests,0))return null;
 return spendBound(result.usage,rates);
}
module.exports={spendBound,resultSpendBound};
