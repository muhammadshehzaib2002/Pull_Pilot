'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');const {runGitNetwork}=require('./git-network.cjs');
const {safeRepo,safePath,exactSha,excluded,sensitive,sourceLanguage,sha,read,writeJson}=require('../pr-scale/common.cjs');
const {validateSnapshot}=require('../pr-scale/snapshot-adapter.cjs');
const {publicHttp}=require('../pr-scale/http.cjs');const publicClients=new Map();
const changedBlobClients=new Map();
const MAX_FILE=65536,MAX_TREE=10000;
function repositoryDirectory(store,repository){if(!safeRepo(repository))throw Error('Invalid repository');return path.resolve(store,'repos',repository.replace('/','__')+'.git');}
function gitOptions(directory,maxBuffer=16*1024*1024){
 const env={...process.env,GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CONFIG_COUNT:'0',GIT_NO_REPLACE_OBJECTS:'1',GIT_NO_LAZY_FETCH:'1'};
 for(const name of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_CONFIG_PARAMETERS','GIT_ASKPASS','SSH_ASKPASS'])delete env[name];
 return {cwd:directory,env,encoding:null,stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:15000,maxBuffer};
}
function git(directory,args,maxBuffer,input){return execFileSync('git',['--no-pager','--no-replace-objects','-c','credential.helper=','-c','core.hooksPath=',...args],{...gitOptions(directory,maxBuffer),...(input!==undefined?{input,stdio:['pipe','pipe','pipe']}:{})});}
function objectSizes(directory,ids){
 const unique=[...new Set(ids)].filter(id=>exactSha(id)&&!/^0+$/.test(id));if(!unique.length)return new Map();
 const lines=git(directory,['cat-file','--batch-check=%(objectname) %(objecttype) %(objectsize)'],16*1024*1024,unique.join('\n')+'\n').toString().trim().split('\n');
 return new Map(lines.map(line=>{const [id,type,size]=line.split(' ');return [id,type==='blob'?Number(size):null];}));
}
async function ensureCommit(directory,repository,commit,withSource=true){
 if(!exactSha(commit)||!safeRepo(repository))throw Error('Invalid fetch target');
 const receiptFile=path.join(directory,'pullpilot-source-receipts.json'),receipts=fs.existsSync(receiptFile)?read(receiptFile):[];
 try{if((!withSource||receipts.includes(commit))&&git(directory,['rev-parse','--verify',commit+'^{commit}']).toString().trim()===commit)return;}catch{}
 await runGitNetwork(['--no-replace-objects','-c','credential.helper=','-c','core.hooksPath=',
  'fetch','--no-tags','--no-recurse-submodules','--depth=1',withSource?'--filter=blob:limit=65537':'--filter=blob:none',`https://github.com/${repository}.git`,commit],gitOptions(directory));
 if(git(directory,['rev-parse','--verify',commit+'^{commit}']).toString().trim()!==commit)throw Error('Fetched commit mismatch');
 if(withSource&&!receipts.includes(commit)){receipts.push(commit);writeJson(receiptFile,receipts);}
}
const resolutionKey=item=>item.baseSha+':'+item.headSha;
function resolution(directory,item){const file=path.join(directory,'pullpilot-comparisons.json');return fs.existsSync(file)?read(file)[resolutionKey(item)]:undefined;}
function saveResolution(directory,item,baseSha,method){
 const file=path.join(directory,'pullpilot-comparisons.json'),data=fs.existsSync(file)?read(file):{};
 data[resolutionKey(item)]={sourceCommit:item.baseSha,headSha:item.headSha,baseSha,method};writeJson(file,data);return baseSha;
}
function mergeBase(directory,item){
 try{const bases=git(directory,['merge-base','--all',item.baseSha,item.headSha]).toString().trim().split('\n');
  if(bases.length===1&&exactSha(bases[0]))return bases[0];
 }catch{}return null;
}
async function ensureMergeBase(directory,item,store){
 const existing=resolution(directory,item);if(existing&&existing.sourceCommit===item.baseSha&&existing.headSha===item.headSha&&exactSha(existing.baseSha))return existing.baseSha;
 let base=mergeBase(directory,item);if(base)return saveResolution(directory,item,base,'git-merge-base');
 // The public compare endpoint resolves full-history ancestry without downloading
 // it. It gets one shared, bounded anonymous request budget, never a user token.
 if(store){try{
  if(!publicClients.has(store))publicClients.set(store,publicHttp({store:path.join(store,'ancestry'),maxRequests:55}));
  const http=publicClients.get(store),compared=await http.json(`https://api.github.com/repos/${item.repository}/compare/${item.baseSha}...${item.headSha}?per_page=1`);
  if(compared.base_commit?.sha!==item.baseSha||!exactSha(compared.merge_base_commit?.sha))throw Error('Comparison identity mismatch');
  writeJson(path.join(store,'ancestry-network-receipt.json'),http.receipt());
  return saveResolution(directory,item,compared.merge_base_commit.sha,'github-compare-exact-refs');
 }catch{/* A denied/exhausted API is not permission to borrow credentials. */}}
 await ensureCommit(directory,item.repository,item.baseSha,false);await ensureCommit(directory,item.repository,item.headSha,false);
 for(const depth of [64,256,1024]){
  await runGitNetwork(['--no-replace-objects','-c','credential.helper=','-c','core.hooksPath=',
   'fetch','--no-tags','--no-recurse-submodules','--depth='+depth,'--filter=blob:none',`https://github.com/${item.repository}.git`,item.baseSha,item.headSha],gitOptions(directory));
  base=mergeBase(directory,item);if(base)return saveResolution(directory,item,base,'git-merge-base-bounded-history');
 }
 throw Object.assign(Error('Unique merge-base unavailable within bounded ancestry'),{reason:'MERGE_BASE_UNAVAILABLE'});
}
async function prepareRepository(store,item){
 const directory=repositoryDirectory(store,item.repository);fs.mkdirSync(directory,{recursive:true});
 if(!fs.existsSync(path.join(directory,'HEAD')))git(directory,['init','--quiet','--bare','.']);
 if(git(directory,['rev-parse','--is-bare-repository']).toString().trim()!=='true')throw Error('Benchmark cache must be bare');
 const base=await ensureMergeBase(directory,item,store);
 await ensureCommit(directory,item.repository,item.headSha);await ensureCommit(directory,item.repository,base);
 if(!changedBlobClients.has(store))changedBlobClients.set(store,publicHttp({store:path.join(store,'changed-blobs'),maxRequests:1,maxNetworkRequests:1000,maxBytes:2*1024*1024}));
 await ensureChangedBlobs(directory,item,base,changedBlobClients.get(store));return directory;
}
async function ensureChangedBlobs(directory,item,baseSha,http){
 const raw=git(directory,['diff','--raw','--abbrev=40','--no-renames','-z',baseSha,item.headSha,'--']).toString('utf8').split('\0');
 const changes=[];for(let i=0;i<raw.length&&raw[i];i+=2){const parts=raw[i].split(' '),name=raw[i+1];
  if(!raw[i].startsWith(':')||!safePath(name)||sensitive(name))throw Object.assign(Error('Unsafe changed path'),{reason:'UNSAFE_CHANGED_PATH'});
  changes.push({name,oldMode:parts[0].slice(1),newMode:parts[1],oldSha:parts[2],newSha:parts[3]});
 }
 if(changes.length>100)throw Object.assign(Error('Production changed-file limit'),{reason:'REVIEW_FILE_LIMIT'});
 const sizes=objectSizes(directory,changes.flatMap(c=>[c.oldSha,c.newSha]));
 for(const change of changes)for(const [id,mode,ref] of [[change.oldSha,change.oldMode,baseSha],[change.newSha,change.newMode,item.headSha]]){
  if(/^0+$/.test(id)||sizes.get(id)!==null)continue;
  if(!['100644','100755'].includes(mode))throw Object.assign(Error('Unsupported changed object'),{reason:'REVIEW_BLOB_LIMIT'});
  // Large bodies are only used to reconstruct Git's bounded diff. Production
  // context/tool reads still exclude files over 64KiB. No target code executes.
  const url=`https://raw.githubusercontent.com/${item.repository}/${ref}/`+change.name.split('/').map(encodeURIComponent).join('/');
  const bytes=http.bytes?await http.bytes(url):Buffer.from(await http.text(url));
  if(!Buffer.isBuffer(bytes)||bytes.length>2*1024*1024)throw Object.assign(Error('Changed blob exceeds reconstruction limit'),{reason:'REVIEW_BLOB_LIMIT'});
  const actual=crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`),bytes])).digest('hex');
  if(actual!==id)throw Object.assign(Error('Pinned raw blob identity mismatch'),{reason:'BLOB_IDENTITY_MISMATCH'});
  const written=git(directory,['hash-object','-w','--stdin'],1024,bytes).toString().trim();if(written!==id)throw Error('Git object write mismatch');
  sizes.set(id,bytes.length);
 }
}
function inventoryAt(directory,headSha,changedPaths){
 if(!exactSha(headSha))throw Error('Invalid head');
 const tree=git(directory,['ls-tree','-r','-z',headSha]).toString('utf8').split('\0').filter(Boolean).map(line=>{
  const match=/^(\d{6}) (\w+) ([a-f0-9]{40})\t([\s\S]+)$/.exec(line);
  if(!match)throw Error('Invalid Git inventory');return {mode:match[1],type:match[2],blobSha:match[3],path:match[4]};
 });
 const sizes=objectSizes(directory,tree.filter(f=>f.type==='blob').map(f=>f.blobSha));
 const entries=tree.map(f=>({mode:f.mode,type:f.type,blobSha:f.blobSha,size:sizes.get(f.blobSha)??Infinity,path:f.path}));
 const eligible=entries.filter(f=>f.type==='blob'&&['100644','100755'].includes(f.mode)&&safePath(f.path)&&!excluded(f.path)&&f.size<=MAX_FILE
  &&(sourceLanguage(f.path)||/\.(?:c|h|json|yaml|yml|md|prisma|graphql|gql|proto|sh)$/.test(f.path)||/(^|\/)go\.mod$/.test(f.path)));
 const changed=new Set(changedPaths);eligible.sort((a,b)=>Number(changed.has(b.path))-Number(changed.has(a.path))||a.path.localeCompare(b.path));
 return {inventory:eligible.slice(0,MAX_TREE).map(({type,...entry})=>entry),eligibleFiles:eligible.length,entries,
  omittedBlobs:entries.filter(f=>f.type==='blob'&&!Number.isFinite(f.size)).length};
}
function readBlob(directory,file){
 if(!exactSha(file.blobSha)||!Number.isSafeInteger(file.size)||file.size<0||file.size>MAX_FILE)throw Error('Invalid blob metadata');
 const bytes=git(directory,['cat-file','blob',file.blobSha],MAX_FILE+1024);
 if(bytes.length!==file.size||crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`),bytes])).digest('hex')!==file.blobSha)throw Error('Git blob integrity mismatch');
 const text=bytes.toString('utf8');return text.includes('\0')||!Buffer.from(text).equals(bytes)?null:text;
}
function snapshotFromGit(directory,item){
 // OCR's range mode uses merge-base(from,to)..to. Retain BOTH upstream refs and
 // the resolved comparison base; never substitute a current branch tip.
 const resolved=resolution(directory,item),baseSha=resolved?.baseSha??mergeBase(directory,item);if(!exactSha(baseSha))throw Object.assign(Error('Merge-base unavailable'),{reason:'MERGE_BASE_UNAVAILABLE'});
 if(resolved&&(resolved.sourceCommit!==item.baseSha||resolved.headSha!==item.headSha))throw Error('Comparison identity mismatch');
 for(const ref of [baseSha,item.headSha])if(!exactSha(ref)||git(directory,['rev-parse','--verify',ref+'^{commit}']).toString().trim()!==ref)throw Error('Pinned commit unavailable');
 const changedPaths=git(directory,['diff','--name-only','--no-renames','-z',baseSha,item.headSha,'--']).toString('utf8').split('\0').filter(Boolean);
 if(!changedPaths.length||changedPaths.some(p=>!safePath(p)||sensitive(p)))throw Object.assign(Error('Unsupported changed paths'),{reason:'UNSAFE_CHANGED_PATH'});
 if(changedPaths.length>100)throw Object.assign(Error('Production changed-file limit'),{reason:'REVIEW_FILE_LIMIT'});
 const raw=git(directory,['diff','--raw','--abbrev=40','--no-renames','-z',baseSha,item.headSha,'--']).toString('utf8').split('\0');
 const changedBlobs=raw.filter(line=>line.startsWith(':')).flatMap(line=>line.split(' ').slice(2,4));
 if([...objectSizes(directory,changedBlobs).values()].some(size=>size===null))throw Object.assign(Error('Changed blob omitted by bounded fetch'),{reason:'REVIEW_BLOB_LIMIT'});
 let diff;
 try{diff=git(directory,['-c','core.quotePath=false','diff','--no-ext-diff','--no-textconv','--no-renames','--unified=3',baseSha,item.headSha,'--'],128*1024).toString('utf8');}
 catch(error){if(error.code==='ENOBUFS')throw Object.assign(Error('Production review diff limit'),{reason:'REVIEW_DIFF_LIMIT'});throw error;}
 if(Buffer.byteLength(diff)>65536)throw Object.assign(Error('Production review diff limit'),{reason:'REVIEW_DIFF_LIMIT'});
 const {inventory,eligibleFiles,entries,omittedBlobs}=inventoryAt(directory,item.headSha,changedPaths),contents=Object.create(null);
 // Initial prepared context is bounded. Investigation can read ANY allowed tree blob lazily.
 for(const file of inventory.slice(0,24)){const text=readBlob(directory,file);if(text!==null)contents[file.path]=text;}
 const notices=entries.filter(f=>f.type==='blob'&&f.mode==='100644'&&f.size<=MAX_FILE&&/^(?:LICEN[CS]E(?:[.-][\w.-]+)?|COPYING(?:[.-][\w.-]+)?|NOTICE(?:[.-][\w.-]+)?)$/i.test(f.path))
  .slice(0,6).map(f=>({path:f.path,text:readBlob(directory,f)}));
 if(!notices.some(n=>n.text))throw Object.assign(Error('Pinned source license notice unavailable'),{reason:'LICENSE_UNAVAILABLE'});
 return validateSnapshot({schemaVersion:1,sourceKind:'git-object-v1',caseId:item.id,repository:item.repository,prNumber:item.prNumber,language:item.language,
  baseSha,headSha:item.headSha,diff,diffSha256:sha(diff),changedPaths,inventory,contents,
  sourceHashes:Object.fromEntries(Object.entries(contents).map(([name,text])=>[name,sha(text)])),notices,
  availability:{treeTruncated:inventory.length<eligibleFiles,eligibleFiles,frozenFiles:Object.keys(contents).length,missingSourceFiles:0,omittedOversizedOrUnavailableBlobs:omittedBlobs,
   selection:'Exact head Git objects; 10000 eligible paths; lazy reads; 64KiB/file; production per-trial discovery/tool limits apply',sourceBytes:Object.values(contents).reduce((n,t)=>n+Buffer.byteLength(t),0)},
  provenance:{dataset:'AACR-Bench',url:item.url,originalDirection:true,sourceCommit:item.baseSha,targetCommit:item.headSha,mergeBaseMethod:resolved?.method??'git-merge-base',comparison:'merge-base(source_commit,target_commit)..target_commit'}});
}
function gitSource(store,snapshot){
 validateSnapshot(snapshot);if(snapshot.sourceKind!=='git-object-v1')throw Error('Expected Git-backed snapshot');
 const directory=repositoryDirectory(store,snapshot.repository);
 const current=inventoryAt(directory,snapshot.headSha,snapshot.changedPaths),atHead=new Map(current.entries.map(file=>[file.path,file]));
 // Extra cached blobs cannot change the frozen allowlist. Verify membership in
 // the exact head rather than requiring the cache to have no additional source.
 if(snapshot.inventory.some(file=>{const actual=atHead.get(file.path);return !actual||actual.blobSha!==file.blobSha||actual.mode!==file.mode||actual.size!==file.size;}))throw Error('Pinned Git inventory changed');
 const counters={treeReads:0,sourceReads:0,missingReads:0};const files=new Map(snapshot.inventory.map(f=>[f.path,f]));
 const ensure=(owner,repo,head)=>{if(owner+'/'+repo!==snapshot.repository||head!==snapshot.headSha)throw Error('Read outside pinned review');};
 const read=async(owner,repo,name,head,signal)=>{ensure(owner,repo,head);signal?.throwIfAborted();counters.sourceReads++;
  const file=files.get(name);if(!file){counters.missingReads++;return null;}const value=readBlob(directory,file);if(value===null)counters.missingReads++;return value;};
 const [owner,repo]=snapshot.repository.split('/');
 return {owner,repo,counters,github:{getTree:async(o,r,head,signal)=>{ensure(o,r,head);signal?.throwIfAborted();counters.treeReads++;return {files:snapshot.inventory,truncated:snapshot.availability.treeTruncated};},
  getFileContent:read,getBlob:async(o,r,blob,signal,maxBytes=MAX_FILE)=>{ensure(o,r,snapshot.headSha);signal?.throwIfAborted();const file=snapshot.inventory.find(f=>f.blobSha===blob&&f.size<=maxBytes);return file?read(o,r,file.path,snapshot.headSha,signal):null;}}};
}
module.exports={repositoryDirectory,git,ensureCommit,mergeBase,ensureMergeBase,prepareRepository,ensureChangedBlobs,inventoryAt,readBlob,snapshotFromGit,gitSource};
