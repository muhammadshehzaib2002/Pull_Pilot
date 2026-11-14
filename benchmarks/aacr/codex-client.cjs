'use strict';
const {execFile}=require('node:child_process');
function subscriptionEnv(env=process.env){
 const allowed=new Set(['path','pathext','systemroot','windir','comspec','temp','tmp','userprofile','home','homedrive','homepath','appdata','localappdata','programfiles','programfiles(x86)','programdata','codex_home','lang','lc_all']);
 return Object.fromEntries(Object.entries(env).filter(([name])=>allowed.has(name.toLowerCase())));
}
function settings(){return [
 'forced_login_method="chatgpt"','model_provider="openai"','approval_policy="never"','web_search="disabled"',
 'features.shell_tool=false','features.shell_snapshot=false','features.apps=false','features.plugins=false','features.hooks=false',
 'features.multi_agent=false','features.memories=false','features.browser_use=false','features.computer_use=false',
 'project_doc_max_bytes=0','mcp_servers={}','hide_agent_reasoning=true','history.persistence="none"',
 'default_permissions="benchmark"','permissions.benchmark.filesystem={":root"="deny",":minimal"="read",":workspace_roots"={"."="read"}}',
 'permissions.benchmark.network.enabled=false',
 ];}
function execArgs({model,schema}){
 if(!/^[a-zA-Z0-9_.-]{1,80}$/.test(model))throw Error('Invalid Codex model name');
 return ['exec','--ignore-user-config','--ignore-rules','--ephemeral','--skip-git-repo-check','--json','--color','never',
  '--model',model,'--output-schema',schema,...settings().flatMap(value=>['-c',value]),'-'];
}
function launch(binary,args,{env=subscriptionEnv(),cwd,input,timeoutMs=180000,signal}={},execute=execFile){
 return new Promise(resolve=>{
  let timer,expired=false;
  if(signal?.aborted)return resolve({exitCode:1,expired:true,stdout:'',stderr:''});
  const stop=()=>{expired=true;if(!Number.isSafeInteger(child.pid)||child.pid<1)return;
   if(process.platform==='win32')execFile('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true},()=>{});
   else child.kill('SIGKILL');
  };
  const child=execute(binary,args,{cwd,env,encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024},(error,stdout='',stderr='')=>{
   clearTimeout(timer);signal?.removeEventListener('abort',stop);resolve({exitCode:error?Number.isInteger(error.code)?error.code:1:0,expired,stdout,stderr});
  });
  if(input!==undefined){child.stdin.on('error',()=>{});child.stdin.end(input);}
  timer=setTimeout(stop,timeoutMs);
  signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();
 });
}
function failure(reason,usage=[]){return Object.assign(Error(reason),{reason,usage});}
function parseEvents(result,model){
 const usage=[];let final=null,completed=false,failed=false,tools=false;
 for(const line of result.stdout.split(/\r?\n/).filter(Boolean)){
  let event;try{event=JSON.parse(line);}catch{throw failure('CODEX_INVALID_EVENT_STREAM',usage);}
  if(event.type==='turn.completed'){
   completed=true;const u=event.usage;
   if(u&&[u.input_tokens,u.output_tokens].every(n=>Number.isSafeInteger(n)&&n>=0))usage.push({provider:'CODEX_PLAN',model,
    inputTokens:u.input_tokens,outputTokens:u.output_tokens,cachedInputTokens:Number.isSafeInteger(u.cached_input_tokens)?u.cached_input_tokens:null,cacheWriteTokens:null});
  }
  if(['turn.failed','error'].includes(event.type))failed=true;
  // `error` items are CLI notices (e.g. model-metadata fallback), not tool use; turn.failed reports real failures.
  if(event.item?.type&&!['agent_message','reasoning','error'].includes(event.item.type))tools=true;
  if(event.type==='item.completed'&&event.item?.type==='agent_message')final=event.item.text;
 }
 if(tools)throw failure('CODEX_UNEXPECTED_TOOL_ACTIVITY',usage);
 if(result.expired)throw failure('CODEX_TIMEOUT_UNCONFIRMED',usage);
 if(result.exitCode||failed||!completed){
  const messages=result.stdout+'\n'+result.stderr;
  const reason=/model_not_found|model is not supported/i.test(messages)?'CODEX_MODEL_UNAVAILABLE'
   :/usage limit|rate.limit|quota|credits.*(?:exhaust|insufficient)/i.test(messages)?'CODEX_PLAN_LIMIT'
   :/sign in|not logged|authentication|forced.login/i.test(messages)?'CODEX_CHATGPT_LOGIN_REQUIRED'
   :'CODEX_REQUEST_FAILED';throw failure(reason,usage);
 }
 if(!usage.length)throw failure('CODEX_USAGE_UNCONFIRMED');
 let raw;try{raw=JSON.parse(final);}catch{throw failure('CODEX_INVALID_FINAL_JSON',usage);}
 return {raw,usage};
}
async function preflight(binary,execute=launch){
 const env=subscriptionEnv(),version=await execute(binary,['--version'],{env,timeoutMs:15000});
 if(version.exitCode||!/^codex-cli [\w.+-]+\s*$/.test(version.stdout.trim()))throw failure('CODEX_CLI_UNAVAILABLE');
 const auth=await execute(binary,['-c','forced_login_method="chatgpt"','login','status'],{env,timeoutMs:15000});
 // Never print or persist authentication output: an API-key login may include
 // sensitive material. Only accept an explicit ChatGPT sign-in.
 if(auth.exitCode||!/logged in (?:using|with) chatgpt/i.test(auth.stdout+'\n'+auth.stderr))throw failure('CODEX_CHATGPT_LOGIN_REQUIRED');
 return {cliVersion:version.stdout.trim(),authentication:'chatgpt',apiKeyFallback:false};
}
module.exports={subscriptionEnv,settings,execArgs,launch,parseEvents,preflight,failure};
