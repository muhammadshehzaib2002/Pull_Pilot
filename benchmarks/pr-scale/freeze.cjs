'use strict';
const path=require('node:path');const {read,sha,writeJson,getObject,validateProtocol}=require('./common.cjs');const {validateSnapshot}=require('./snapshot-adapter.cjs');
function freeze(manifest,protocol,store,{requireComplete=false}={}) {
 validateProtocol(protocol);if(manifest.protocolSha256!==sha(protocol))throw new Error('Protocol hash mismatch');
 const cases=manifest.cases.filter(c=>c.status==='FROZEN').map(c=>{
  const data=validateSnapshot(getObject(store,c.snapshotSha256));
  if(data.caseId!==c.id||data.repository!==c.repository||data.prNumber!==c.prNumber||data.headSha!==c.headSha||data.baseSha!==c.mergeBaseSha||data.language!==c.language)throw new Error('Manifest/snapshot identity mismatch');
  return {id:c.id,repository:c.repository,prNumber:c.prNumber,url:c.url,language:c.language,baseSha:data.baseSha,headSha:c.headSha,snapshotSha256:c.snapshotSha256};
 }).sort((a,b)=>sha([protocol.seed,a.id]).localeCompare(sha([protocol.seed,b.id])));
 if(!cases.length)throw new Error('No frozen inputs');
 let complete=true;
 for(const lang of protocol.languages){
  const selected=cases.filter(c=>c.language===lang.name),target=manifest.split==='pilot'?lang.pilotTarget:lang.testTarget;
  const allowed=manifest.split==='pilot'?lang.pilotRepositories:lang.testRepositories;
  if(selected.some(c=>!allowed.includes(c.repository)))throw new Error('Case is outside its disjoint repository pool');
  if(selected.length!==target)complete=false;
  if(selected.length>target)throw new Error('Frozen language quota exceeded');
  if(manifest.split==='test')for(const repository of new Set(selected.map(c=>c.repository)))if(selected.filter(c=>c.repository===repository).length>target*.2)throw new Error('Repository share exceeded');
 }
 if(requireComplete&&!complete)throw new Error('Dataset quota is incomplete');
 const value={schemaVersion:1,protocolSha256:sha(protocol),split:manifest.split,target:manifest.target,complete,cases,groundTruth:'UNADJUDICATED',labelPolicy:'No accuracy claims before independent adjudication'};
 return {...value,datasetSha256:sha(value)};
}
function validateLock(lock){const {datasetSha256,...data}=lock;if(sha(data)!==datasetSha256||!Array.isArray(lock.cases)||!lock.cases.length||new Set(lock.cases.map(c=>c.id)).size!==lock.cases.length)throw new Error('Invalid dataset lock');return lock;}
if(require.main===module){try{const [manifestFile,store,out]=process.argv.slice(2);if(!manifestFile||!store||!out)throw new Error('Usage: node freeze.cjs manifest.json store output.json');const value=freeze(read(manifestFile),read(path.join(__dirname,'protocol.json')),store);writeJson(out,value);console.log(JSON.stringify({cases:value.cases.length,target:value.target,complete:value.complete,datasetSha256:value.datasetSha256}));}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={freeze,validateLock};
