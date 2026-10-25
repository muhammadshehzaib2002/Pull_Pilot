'use strict';
const {spendBound}=require('../pr-scale/spend-bound.cjs');
// Benchmark-only wrapper. The production prompts, tools, model parameters and
// response validation are unchanged. No extra generation or retries are added.
function installGeminiSpendGuard(provider,{model,rates,maximumRequestUsd,maximumOutputTokens,remainingUsd,save,fail}){
 const client=provider.aiClient;
 if(!client||typeof client.getGenerativeModel!=='function'||![maximumRequestUsd,remainingUsd].every(n=>Number.isFinite(n)&&n>0))throw Error('Cannot install Gemini spending guard');
 const ledger={schemaVersion:1,model,remainingUsd,maximumRequestUsd,status:'READY',requests:[],note:'Reservations are conservative allowances, not confirmed charges.'};
 const persist=()=>save(structuredClone(ledger));
 const total=()=>ledger.requests.reduce((n,r)=>n+(r.actualTokenBoundUsd??r.maximumUsd),0);
 const original=client.getGenerativeModel.bind(client);let active=false;
 client.getGenerativeModel=(params,...args)=>{
  if(params.model!==model||params.generationConfig?.maxOutputTokens!==maximumOutputTokens||params.cachedContent
   ||params.tools?.some(tool=>!tool.functionDeclarations||Object.keys(tool).some(key=>key!=='functionDeclarations')))throw fail();
  const instance=original(params,...args),generate=instance.generateContent.bind(instance);
  instance.generateContent=async(request,options)=>{
   if(active||ledger.status==='UNCONFIRMED'||ledger.status==='SPEND_RESERVATION')throw fail();
   if(request&&typeof request==='object'&&!Array.isArray(request)&&Object.keys(request).some(key=>key!=='contents'))throw fail();
   if(total()+maximumRequestUsd>remainingUsd){ledger.status='SPEND_RESERVATION';persist();throw fail();}
   const receipt={index:ledger.requests.length+1,state:'RESERVED',maximumUsd:maximumRequestUsd,actualTokenBoundUsd:null};
   ledger.requests.push(receipt);active=true;
   try{
    // Persist BEFORE generation. A crash or missing response keeps this entire
    // request's model-capacity reservation; it can never be priced as zero.
    persist();
    const result=await generate(request,options),usage=result.response?.usageMetadata;
    const input=usage?.promptTokenCount,totalTokens=usage?.totalTokenCount;
    const cost=Number.isSafeInteger(input)&&Number.isSafeInteger(totalTokens)&&totalTokens>=input
     ?spendBound([{provider:'GEMINI',model,inputTokens:input,outputTokens:totalTokens-input,cacheWriteTokens:0}],rates):null;
    if(cost===null||cost>maximumRequestUsd){ledger.status='UNCONFIRMED';persist();throw fail();}
    receipt.state='METERED';receipt.inputTokens=input;receipt.outputTokens=totalTokens-input;receipt.actualTokenBoundUsd=cost;
    persist();return result;
   }catch(error){
    if(receipt.state==='RESERVED'){receipt.state='UNCONFIRMED';ledger.status='UNCONFIRMED';if(Number.isInteger(error.status))receipt.httpStatus=error.status;persist();}
    throw error;
   }finally{active=false;}
  };
  return instance;
 };
 persist();return {ledger,total};
}
module.exports={installGeminiSpendGuard};
