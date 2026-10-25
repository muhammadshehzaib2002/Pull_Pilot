'use strict';
const {spawn}=require('node:child_process');
const readline=require('node:readline');
const {subscriptionEnv,settings}=require('./codex-client.cjs');
function limitSnapshot(result){
 const value=result?.rateLimitsByLimitId?.codex??result?.rateLimits;
 const window=w=>w&&Number.isFinite(w.usedPercent)&&w.usedPercent>=0&&Number.isSafeInteger(w.windowDurationMins)&&w.windowDurationMins>0
  ?{usedPercent:w.usedPercent,windowMinutes:w.windowDurationMins,resetsAt:Number.isFinite(w.resetsAt)?w.resetsAt:null}:null;
 const primary=window(value?.primary),secondary=window(value?.secondary);
 if(!primary&&!secondary)throw Object.assign(Error('CODEX_PLAN_LIMIT_UNCONFIRMED'),{reason:'CODEX_PLAN_LIMIT_UNCONFIRMED'});
 return {observedAt:new Date().toISOString(),primary,secondary,exhausted:[primary,secondary].some(w=>w&&w.usedPercent>=100)};
}
function readPlanLimits(binary,{create=spawn,timeoutMs=15000}={}){
 return new Promise((resolve,reject)=>{
  const child=create(binary,['app-server',...settings().flatMap(value=>['-c',value])],{env:subscriptionEnv(),windowsHide:true,stdio:['pipe','pipe','ignore']});
  let settled=false;const timer=setTimeout(()=>finish(),timeoutMs);
  function finish(value){if(settled)return;settled=true;clearTimeout(timer);child.stdin.end();
   // This server has no model threads or subprocess tools. Close only this
   // owned process if it does not exit after stdio closes.
   const cleanup=setTimeout(()=>child.kill(),1000);cleanup.unref();child.once('exit',()=>clearTimeout(cleanup));
   if(value)resolve(value);else reject(Object.assign(Error('CODEX_PLAN_LIMIT_UNCONFIRMED'),{reason:'CODEX_PLAN_LIMIT_UNCONFIRMED'}));
  }
  const send=value=>child.stdin.write(JSON.stringify(value)+'\n');
  child.on('error',()=>finish());child.on('exit',()=>{if(!settled)finish();});child.stdin.on('error',()=>finish());
  readline.createInterface({input:child.stdout}).on('line',line=>{
   let message;try{message=JSON.parse(line);}catch{return;}
   if(message.id===1){if(message.error)return finish();send({method:'initialized',params:{}});send({method:'account/rateLimits/read',id:2});}
   if(message.id===2){if(message.error)return finish();try{finish(limitSnapshot(message.result));}catch{finish();}}
  });
  // Only initialize and read rate limits. No login, credit purchase/reset,
  // account changes, inference, or API-key fallback is implemented here.
  send({method:'initialize',id:1,params:{clientInfo:{name:'pullpilot_benchmark_limit_read',title:'PullPilot benchmark limit check',version:'1.0.0'}}});
 });
}
async function readPlanLimitsWithRetry(binary,options={}){
 let error;for(let attempt=0;attempt<3;attempt++){
  try{return await readPlanLimits(binary,options);}catch(value){error=value;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,250*(attempt+1)));}
 }throw error;
}
module.exports={limitSnapshot,readPlanLimits,readPlanLimitsWithRetry};
