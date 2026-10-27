'use strict';
// Fixed offline retrieval trace, not a replay of model tool calls or a quality
// evaluation. Frozen third-party source is inspected as text only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../../..');
const {read,getObject,writeJson,sha}=require(path.join(root,'benchmarks/pr-scale/common.cjs'));
const {snapshotSource}=require(path.join(root,'benchmarks/pr-scale/snapshot-adapter.cjs'));
const {validateSnapshot}=require(path.join(root,'benchmarks/backend-snapshot.cjs'));
const lock=read(path.join(root,'benchmarks/pr-scale/pilot-lock.v1.json'));
if(!process.argv[2]||!process.argv[3])throw Error('Require baseline-snapshot directory and fresh output directory');
const output=path.resolve(process.argv[3]);
if(fs.existsSync(path.join(output,'report.json')))throw Error('Refusing to overwrite a recorded probe');
const baseline=validateSnapshot(path.resolve(process.argv[2]));
const factories={baseline:require(path.join(baseline.base,'services/review-investigation-tools.js')).createReviewInvestigationTools,
 candidate:require(path.join(root,'apps/backend/dist/services/review-investigation-tools.js')).createReviewInvestigationTools};
const parse=value=>{try{return JSON.parse(value.content);}catch{return null;}};
(async()=>{
 const rows=[];
 for(const item of lock.cases){
  const snapshot=getObject(path.join(root,'.benchmark-datasets/pr-scale'),item.snapshotSha256);
  const target=snapshot.changedPaths.filter(p=>/\.(?:py|pyi|js|jsx|ts|tsx|mts|cts|mjs|cjs|go|java|kt|cs|cpp|cc|cxx|hpp|hxx|h|php|rs|rb|swift)$/.test(p)&&Object.hasOwn(snapshot.contents,p)).sort()[0];
  const row={caseId:item.id,snapshotSha256:item.snapshotSha256,target:target??null,variants:{}};
  if(target)for(const [name,create]of Object.entries(factories)){
   const source=snapshotSource(snapshot),signal=new AbortController().signal;
   const execute=create({github:source.github,owner:source.owner,repo:source.repo,headSha:snapshot.headSha,ignore:[],preferredPaths:snapshot.changedPaths,knownUnavailablePaths:source.knownUnavailablePaths,beforeRead:async()=>{}});
   const query='__PULLPILOT_OFFLINE_RETRIEVAL_PROBE_'+sha(snapshot.diff).slice(0,16);
   assert.ok(!Object.values(snapshot.contents).some(body=>body.includes(query)));
   const search=await execute('search_code',{query},signal);
   const read=await execute('read_file',{path:target,startLine:1,endLine:20},signal);
   const data=parse(read)?.data;
   row.variants[name]={targetReadable:Array.isArray(data?.lines)&&data.lines.length>0,returnedLines:data?.lines?.length??0,
    searchPartial:Boolean(search.partial),searchReasons:search.reasons??(search.reason?[search.reason]:[]),readReason:read.reason??null,
    sourceLookups:source.counters.sourceReads,missingLookups:source.counters.missingReads};
  }
  rows.push(row);
 }
 const eligible=rows.filter(row=>row.target);
 const report={schemaVersion:1,createdAt:new Date().toISOString(),datasetSha256:lock.datasetSha256,baselineCommit:baseline.manifest.gitCommit,
  candidateImplementationSha256:require(path.join(root,'benchmarks/run.cjs')).implementationHash(),
  scope:'Offline deterministic retrieval trace on frozen 17-PR pilot. For each PR, broad no-match search followed by lines 1-20 of the lexicographically first saved changed source file. Target selection uses paths/availability only. No model, network source fetches or third-party execution. Not a replay of live calls and not bug detection or overall investigation completion.',
  frozenPRs:lock.cases.length,eligiblePRs:eligible.length,withoutEligibleSavedChangedSource:rows.length-eligible.length,
  variants:Object.fromEntries(['baseline','candidate'].map(v=>[v,{readableTargets:eligible.filter(r=>r.variants[v].targetReadable).length,
   sourceLookups:eligible.reduce((n,r)=>n+r.variants[v].sourceLookups,0),missingLookups:eligible.reduce((n,r)=>n+r.variants[v].missingLookups,0)}])),rows};
 fs.mkdirSync(output,{recursive:true});writeJson(path.join(output,'report.json'),report);
 console.log(JSON.stringify({...report,rows:undefined},null,2));
})().catch(error=>{console.error(error.message);process.exitCode=1;});
