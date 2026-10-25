'use strict';
const {execFile,execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
function killTree(child){
 if(!Number.isSafeInteger(child?.pid)||child.pid<1)return false;
 if(process.platform==='win32'){
  try{execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore',timeout:10000});return true;}catch{return false;}
 }else{try{process.kill(-child.pid,'SIGKILL');}catch{child.kill('SIGKILL');}return false;}
}
/** Own the timeout: Node's execFile timeout kills only the Windows launcher and
 * can leave git-remote-https/index-pack running with a shallow.lock held. */
function runGitNetwork(args,options,{timeoutMs=120000,execute=execFile,terminate=killTree}={}){
 return new Promise((resolve,reject)=>{
  const shallowLock=options.cwd&&path.basename(options.cwd).endsWith('.git')?path.join(options.cwd,'shallow.lock'):null;
  const preexistingLock=shallowLock&&fs.existsSync(shallowLock);
  let done=false,child,timer;const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value);};
  child=execute('git',args,{...options,detached:process.platform!=='win32',timeout:0,maxBuffer:32*1024*1024},(error,stdout,stderr)=>{
   if(error){const text=stderr?.toString()??'';const reason=/\.lock|another git process/i.test(text)?'GIT_CACHE_BUSY':/not our ref|couldn't find remote ref|unadvertised object/i.test(text)?'PINNED_COMMIT_UNAVAILABLE':'GIT_FETCH_FAILED';
    finish(Object.assign(Error('Public pinned Git fetch failed'),{reason}));
   }else finish(null,stdout);
  });
  timer=setTimeout(()=>{
   const treeStopped=terminate(child);
   // Only remove the lock created by THIS fetch, after Windows confirms the
   // whole owned process tree is gone. Preexisting locks are never touched.
   try{if(treeStopped&&!preexistingLock&&shallowLock&&fs.existsSync(shallowLock)){
    const cache=fs.realpathSync(options.cwd),target=fs.realpathSync(shallowLock);
    if(path.dirname(target).toLowerCase()===cache.toLowerCase())fs.unlinkSync(target);
   }}catch{/* A cleanup race must not turn a timed-out fetch into a process crash. */}
   finish(Object.assign(Error('Public Git fetch timed out'),{reason:'GIT_FETCH_TIMEOUT'}));
  },timeoutMs);
  let bytes=0;const count=chunk=>{bytes+=chunk.length;if(bytes>16*1024*1024){terminate(child);finish(Object.assign(Error('Git output limit'),{reason:'GIT_OUTPUT_LIMIT'}));}};
  child.stdout?.on('data',count);child.stderr?.on('data',count);
 });
}
module.exports={runGitNetwork,killTree};
