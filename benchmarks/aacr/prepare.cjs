'use strict';
const fs=require('node:fs'),path=require('node:path');
const {read,sha,writeJson,putObject,getObject,cliArgs}=require('../pr-scale/common.cjs');
const {validateSnapshot}=require('../pr-scale/snapshot-adapter.cjs');
const {prepareRepository,snapshotFromGit}=require('./git-source.cjs');
function selection(instances){
 const languages=[...new Set(instances.map(i=>i.language))].sort(),buckets=languages.map(language=>instances.filter(i=>i.language===language).sort((a,b)=>sha(['aacr-v1',a.id]).localeCompare(sha(['aacr-v1',b.id]))));
 const ordered=[];for(let n=0;ordered.length<instances.length;n++)for(const bucket of buckets)if(bucket[n])ordered.push(bucket[n]);return ordered;
}
function makeLock(manifest,store){
 const cases=manifest.cases.filter(i=>i.status==='FROZEN').map(({referenceComments,...item})=>{const snapshot=validateSnapshot(getObject(store,item.snapshotSha256));
  if(snapshot.caseId!==item.id||snapshot.repository!==item.repository||snapshot.provenance.sourceCommit!==item.baseSha||snapshot.headSha!==item.headSha)throw Error('Prepared source identity mismatch');
  return {id:item.id,instanceId:item.instanceId,repository:item.repository,prNumber:item.prNumber,url:item.url,language:item.language,sourceCommit:item.baseSha,baseSha:snapshot.baseSha,headSha:item.headSha,snapshotSha256:item.snapshotSha256};});
 if(!cases.length)return null;
 const data={schemaVersion:1,dataset:'AACR-Bench',upstream:manifest.upstream,comparisonRecipe:'merge-base-v1',split:'external-public-benchmark',target:manifest.cases.length,
  complete:cases.length===manifest.cases.length,cases,groundTruth:'UPSTREAM_REFERENCES_HELD_SEPARATELY',labelPolicy:'AACR annotations retained outside model inputs; scoring pending'};
 return {...data,datasetSha256:sha(data)};
}
async function byRepository(items,concurrency,operation){
 if(!Number.isSafeInteger(concurrency)||concurrency<1||concurrency>4)throw Error('Preparation concurrency must be 1 through 4');
 const groups=new Map();for(const item of items){if(!groups.has(item.repository))groups.set(item.repository,[]);groups.get(item.repository).push(item);}
 const queues=[...groups.values()];await Promise.all(Array.from({length:Math.min(concurrency,queues.length)},async()=>{
  for(let group;(group=queues.shift());)for(const item of group)await operation(item);
 }));
}
async function prepare({store,limit=2,caseId,concurrency=4,reasons,prepareRepo=prepareRepository}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('Invalid preparation limit');
 const dataset=read(path.join(store,'dataset.json')),filename=path.join(store,'preparation.json');
 const manifest=fs.existsSync(filename)?read(filename):{schemaVersion:1,upstream:dataset.upstream,datasetSha256:sha(dataset),cases:selection(dataset.instances).map(({referenceComments,...item})=>({...item,status:'PENDING'}))};
 if(manifest.datasetSha256!==sha(dataset))throw Error('Preparation dataset changed');
 if(manifest.comparisonRecipe!=='merge-base-v1'){
  manifest.previousComparisonRecipe=manifest.comparisonRecipe??'direct-range-v1';manifest.comparisonRecipe='merge-base-v1';
  for(const item of manifest.cases){if(item.snapshotSha256)item.previousSnapshotSha256=item.snapshotSha256;delete item.snapshotSha256;delete item.reason;item.status='PENDING';}
 }
 if(caseId&&!manifest.cases.some(i=>i.id===caseId))throw Error('Unknown case');
 const selected=manifest.cases.filter(i=>i.status!=='FROZEN'&&(!caseId||i.id===caseId)&&(!reasons||reasons.includes(i.reason))).slice(0,limit);
 const save=()=>{manifest.summary={total:manifest.cases.length,frozen:manifest.cases.filter(i=>i.status==='FROZEN').length,errors:manifest.cases.filter(i=>i.status==='ERROR').length,pending:manifest.cases.filter(i=>i.status==='PENDING').length};writeJson(filename,manifest);const lock=makeLock(manifest,store);if(lock)writeJson(path.join(store,'lock.json'),lock);};
 save();await byRepository(selected,concurrency,async item=>{
  console.log('Preparing '+item.repository+' PR #'+item.prNumber);
  try{const directory=await prepareRepo(store,item),snapshot=snapshotFromGit(directory,item);item.snapshotSha256=putObject(store,snapshot);item.status='FROZEN';item.sourceAvailability=snapshot.availability;delete item.reason;}
  catch(error){item.status='ERROR';item.reason=error.reason??'GIT_SOURCE_UNAVAILABLE';}
  save();
 });
 return manifest;
}
async function main(){const opts=cliArgs(process.argv.slice(2),['store','limit','case','concurrency','retry-reasons']);const value=await prepare({store:path.resolve(opts.store??'.benchmark-datasets/aacr'),limit:Number(opts.limit??2),caseId:opts.case,concurrency:Number(opts.concurrency??4),reasons:opts['retry-reasons']?.split(',')});console.log(JSON.stringify(value.summary,null,2));if(value.summary.errors)process.exitCode=2;}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={selection,makeLock,prepare,byRepository};
