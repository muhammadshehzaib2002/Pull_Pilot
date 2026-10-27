'use strict';
const {sha,safePath,safeRepo,exactSha,excluded,sensitive}=require('./common.cjs');

function validateSnapshot(snapshot) {
 const maxInventory=snapshot.sourceKind==='git-object-v1'?10000:1000;
 if(snapshot.schemaVersion!==1||!safeRepo(snapshot.repository)||!exactSha(snapshot.headSha)||!exactSha(snapshot.baseSha)||typeof snapshot.diff!=='string'||Buffer.byteLength(snapshot.diff)>65536||sha(snapshot.diff)!==snapshot.diffSha256||!Array.isArray(snapshot.inventory)||snapshot.inventory.length>maxInventory||!Array.isArray(snapshot.changedPaths)||snapshot.changedPaths.some(p=>!safePath(p)||sensitive(p)))throw new Error('Invalid frozen snapshot');
 const paths=new Set();
 for(const file of snapshot.inventory){
  if(!safePath(file.path)||excluded(file.path)||paths.has(file.path)||!exactSha(file.blobSha)||!['100644','100755'].includes(file.mode)||!Number.isSafeInteger(file.size)||file.size<0||file.size>65536)throw new Error('Invalid frozen source inventory');paths.add(file.path);
 }
 for(const [name,content] of Object.entries(snapshot.contents)){
  if(!paths.has(name)||typeof content!=='string'||content.includes('\0')||Buffer.byteLength(content)>65536||sha(content)!==snapshot.sourceHashes[name])throw new Error('Invalid frozen source');
  const file=snapshot.inventory.find(file=>file.path===name),blob=Buffer.from(content);
  if(require('node:crypto').createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${blob.length}\0`),blob])).digest('hex')!==file.blobSha)throw new Error('Frozen Git blob identity mismatch');
 }
 return snapshot;
}
/** Only this allowlist is visible to production retrieval. Labels and HTTP cache are not. */
function snapshotSource(snapshot) {
 validateSnapshot(snapshot);const tree={files:snapshot.inventory,truncated:snapshot.availability.treeTruncated};
 const counters={treeReads:0,sourceReads:0,missingReads:0};
 const ensure=(owner,repo,head)=>{if(owner+'/'+repo!==snapshot.repository||head!==snapshot.headSha)throw new Error('Read outside frozen review target');};
 const [owner,repo]=snapshot.repository.split('/');
 const getFileContent=async(o,r,name,head,signal)=>{ensure(o,r,head);signal?.throwIfAborted();counters.sourceReads++;
  const value=Object.hasOwn(snapshot.contents,name)?snapshot.contents[name]:undefined;if(value===undefined){counters.missingReads++;return null;}return value;};
 const github={getTree:async(o,r,head,signal)=>{ensure(o,r,head);signal?.throwIfAborted();counters.treeReads++;return tree;},getFileContent,
 getBlob:async(o,r,blob,signal,maxBytes=65536)=>{ensure(o,r,snapshot.headSha);signal?.throwIfAborted();
  const file=snapshot.inventory.find(f=>f.blobSha===blob&&snapshot.contents[f.path]!==undefined);
  if(!file){counters.sourceReads++;counters.missingReads++;return null;}
  const value=await getFileContent(o,r,file.path,snapshot.headSha,signal);return Buffer.byteLength(value)>maxBytes?null:value;}};
 return {github,owner,repo,counters,knownUnavailablePaths:snapshot.inventory.filter(file=>!Object.hasOwn(snapshot.contents,file.path)).map(file=>file.path)};
}
function preparedContext(snapshot,backend,config) {
 const ignored=require('picomatch')(config.ignore,{dot:true});
 const diff=backend('services/diff-filter.service.js').DiffFilterService.filterDiff(snapshot.diff,config).filteredDiff;
 const selected=new Set(snapshot.changedPaths);
 const paths=Object.keys(snapshot.contents).filter(name=>!selected.has(name)&&!ignored(name)).sort().slice(0,4);
 const {changedSourceContext}=backend('services/changed-source-context.js');
 const changed=changedSourceContext(diff,new Map(Object.entries(snapshot.contents).filter(([name])=>!ignored(name))),snapshot.changedPaths.filter(name=>!ignored(name)),4);
 return {files:paths.map(name=>({path:name,content:snapshot.contents[name],reasons:['Frozen prepared context; relationship not asserted'],hops:1})),
  changedSource:changed.excerpts,changedSourceIncomplete:changed.incomplete,droppedPaths:[],treeTruncated:snapshot.availability.treeTruncated,
  incomplete:snapshot.availability.missingSourceFiles>0};
}
async function trialContext({snapshot,backend,variant,config,signal,source:providedSource}) {
 if(!['baseline','investigation'].includes(variant))throw new Error('Invalid trial variant');
 if(snapshot.sourceKind==='git-object-v1'&&!providedSource)throw new Error('Git-backed snapshot requires its pinned source adapter');
 validateSnapshot(snapshot);const source=providedSource??snapshotSource(snapshot);
 if(variant==='baseline')return {context:preparedContext(snapshot,backend,config),source};
 const sources=new Map(),imports=new Map();
 const {buildReviewContext}=backend('services/context-builder.js');
 const filtered=backend('services/diff-filter.service.js').DiffFilterService.filterDiff(snapshot.diff,config);
 const context=await buildReviewContext({ghService:source.github,owner:source.owner,repo:source.repo,repositoryId:'benchmark:'+snapshot.caseId,headSha:snapshot.headSha,
  changedPaths:filtered.includedFiles,diff:filtered.filteredDiff,config:config.context,ignore:config.ignore,signal,
  cache:{get:async(_repo,sha)=>sources.get(sha)??null,put:async(_repo,sha,_path,content)=>{sources.set(sha,content);}},
  importCache:{getMany:async()=>new Map(imports),put:async(_repo,sha,value)=>{imports.set(sha,value);}}});
 return {context,source};
}
function investigationForGroup({snapshot,backend,source,ignore,signal,onReport}) {
 const {createReviewInvestigationTools}=backend('services/review-investigation-tools.js');
 const execute=source.investigationExecute??=createReviewInvestigationTools({github:source.github,owner:source.owner,repo:source.repo,headSha:snapshot.headSha,ignore,preferredPaths:snapshot.changedPaths,
  knownUnavailablePaths:source.knownUnavailablePaths,beforeRead:async()=>{signal.throwIfAborted();}});
 const checkpoints=new Map();
 return {execute,beforeTurn:async()=>{signal.throwIfAborted();},checkpoint:async(step,operation)=>{
  if(!checkpoints.has(step))checkpoints.set(step,await operation());return checkpoints.get(step);},onComplete:onReport};
}
module.exports={validateSnapshot,snapshotSource,preparedContext,trialContext,investigationForGroup};
