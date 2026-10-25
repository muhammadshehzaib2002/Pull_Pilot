'use strict';
const {execFile,execFileSync}=require('node:child_process');
function killTree(child){
 if(!Number.isSafeInteger(child?.pid)||child.pid<1)return;
 if(process.platform==='win32'){
  try{execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore',timeout:10000});}catch{}
 }else{try{process.kill(-child.pid,'SIGKILL');}catch{child.kill('SIGKILL');}}
}
/** Own the timeout: Node's execFile timeout kills only the Windows launcher and
 * can leave git-remote-https/index-pack running with a shallow.lock held. */
function runGitNetwork(args,options,{timeoutMs=120000,execute=execFile,terminate=killTree}={}){
 return new Promise((resolve,reject)=>{
  let done=false,child,timer;const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value);};
  child=execute('git',args,{...options,detached:process.platform!=='win32',timeout:0,maxBuffer:32*1024*1024},(error,stdout,stderr)=>{
   if(error){const text=stderr?.toString()??'';const reason=/\.lock|another git process/i.test(text)?'GIT_CACHE_BUSY':/not our ref|couldn't find remote ref|unadvertised object/i.test(text)?'PINNED_COMMIT_UNAVAILABLE':'GIT_FETCH_FAILED';
    finish(Object.assign(Error('Public pinned Git fetch failed'),{reason}));
   }else finish(null,stdout);
  });
  timer=setTimeout(()=>{terminate(child);finish(Object.assign(Error('Public Git fetch timed out'),{reason:'GIT_FETCH_TIMEOUT'}));},timeoutMs);
  let bytes=0;const count=chunk=>{bytes+=chunk.length;if(bytes>16*1024*1024){terminate(child);finish(Object.assign(Error('Git output limit'),{reason:'GIT_OUTPUT_LIMIT'}));}};
  child.stdout?.on('data',count);child.stderr?.on('data',count);
 });
}
module.exports={runGitNetwork,killTree};
