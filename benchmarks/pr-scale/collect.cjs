'use strict';
const fs=require('node:fs'); const path=require('node:path');
const {read,sha,writeJson,safeRepo,safePath,exactSha,excluded,sensitive,sourceLanguage,validateProtocol,putObject,getObject,cliArgs}=require('./common.cjs');
const {publicHttp,CollectionPause}=require('./http.cjs');
const root=path.resolve(__dirname,'../..');
const api=repo=>'https://api.github.com/repos/'+repo;
const raw=(repo,ref,name)=>'https://raw.githubusercontent.com/'+repo+'/'+ref+'/'+name.split('/').map(encodeURIComponent).join('/');
function initial(protocol,split) { return {schemaVersion:1,protocolSha256:sha(protocol),split,target:split==='pilot'?protocol.pilotTarget:protocol.testTarget,
  status:'COLLECTING_UNLABELED_INPUTS',repositories:[],cases:[],collectionRuns:[]}; }
function summary(manifest) {
  const count=status=>manifest.cases.filter(c=>c.status===status).length;
  return {target:manifest.target,candidates:manifest.cases.length,frozen:count('FROZEN'),remainingToTarget:Math.max(0,manifest.target-count('FROZEN')),excluded:count('EXCLUDED'),pending:manifest.cases.length-count('FROZEN')-count('EXCLUDED'),
    labelsVerified:0,aiReviews:0,byLanguage:Object.fromEntries([...new Set(manifest.cases.map(c=>c.language))].map(l=>[l,{candidates:manifest.cases.filter(c=>c.language===l).length,frozen:manifest.cases.filter(c=>c.language===l&&c.status==='FROZEN').length}]))};
}
async function discover({protocol,split,manifest,http,save}) {
  for(const language of protocol.languages) {
    const repositories=split==='pilot'?language.pilotRepositories:language.testRepositories;
    const target=(split==='pilot'?language.pilotTarget:Math.floor(language.testTarget*protocol.maxRepositoryShare))*3;
    for(const repository of repositories) {
      if(!safeRepo(repository)) throw new Error('Unsafe repository');
      let state=manifest.repositories.find(r=>r.repository===repository);
      if(!state){state={repository,language:language.name,status:'PENDING',pages:0};manifest.repositories.push(state);}
      if(state.status==='DONE') continue;
      for(let page=state.pages+1;page<=protocol.limits.maxPagesPerRepository;page++) {
        let pulls;
        try{pulls=await http.json(api(repository)+`/pulls?state=closed&sort=created&direction=desc&per_page=100&page=${page}`);}
        catch(error){if(error instanceof CollectionPause)throw error;state.status='UNAVAILABLE';state.reason=error.reason??'REPOSITORY_UNAVAILABLE';await save();break;}
        if(!Array.isArray(pulls)) throw new Error('Invalid PR inventory');
        const eligible=pulls.filter(p=>p.merged_at&&!p.draft&&p.state==='closed'&&Number.isFinite(Date.parse(p.merged_at))&&Date.parse(p.merged_at)<=Date.parse(protocol.cutoff)
          &&exactSha(p.base?.sha)&&exactSha(p.head?.sha)&&Number.isSafeInteger(p.number)&&p.number>0&&p.base.repo?.private===false);
        eligible.sort((a,b)=>sha([protocol.seed,repository,a.number]).localeCompare(sha([protocol.seed,repository,b.number])));
        for(const p of eligible) {
          if(manifest.cases.filter(c=>c.repository===repository).length>=target)break;
          const id=sha([repository.toLowerCase(),p.number]).slice(0,24);
          if(manifest.cases.some(c=>c.id===id))continue;
          manifest.cases.push({id,repository,prNumber:p.number,url:`https://github.com/${repository}/pull/${p.number}`,language:language.name,
            candidateLanguageBasis:'repository pool; changed-source verification pending',baseRefSha:p.base.sha,headSha:p.head.sha,mergedAt:p.merged_at,
            licenseHint:p.base.repo.license?.spdx_id??null,status:'CANDIDATE',groundTruth:'UNADJUDICATED'});
        }
        state.pages=page;
        if(manifest.cases.filter(c=>c.repository===repository).length>=target||!pulls.length)state.status='DONE';
        await save(); if(state.status==='DONE')break;
      }
      if(!['DONE','UNAVAILABLE'].includes(state.status)){state.status='PAGE_LIMIT';await save();}
    }
  }
}
function diffFor(files) {
  const pieces=[];
  for(const file of files) {
    if(!safePath(file.filename)||file.previous_filename&&!safePath(file.previous_filename)||sensitive(file.filename)||file.previous_filename&&sensitive(file.previous_filename))throw Object.assign(new Error('Unsafe changed path'),{reason:'SENSITIVE_OR_UNSAFE_PATH'});
    if(!['added','modified','removed','renamed'].includes(file.status))throw Object.assign(new Error('Unsupported file status'),{reason:'UNSUPPORTED_FILE_STATUS'});
    if(typeof file.patch!=='string')throw Object.assign(new Error('Unavailable full patch'),{reason:'PATCH_UNAVAILABLE'});
    const lines=file.patch.split('\n');
    const added=lines.filter(line=>line.startsWith('+')).length,removed=lines.filter(line=>line.startsWith('-')).length;
    if(added!==file.additions||removed!==file.deletions||!/^@@ /m.test(file.patch))throw Object.assign(new Error('Incomplete patch'),{reason:'PATCH_INCOMPLETE'});
    const old='a/'+(file.previous_filename??file.filename),next='b/'+file.filename;
    pieces.push(`diff --git ${JSON.stringify(old)} ${JSON.stringify(next)}\n--- ${file.status==='added'?'/dev/null':JSON.stringify(old)}\n+++ ${file.status==='removed'?'/dev/null':JSON.stringify(next)}\n${file.patch}\n`);
  }
  return pieces.join('\n');
}
async function snapshot({item,protocol,http}) {
  if(!item.licenseHint||item.licenseHint==='NOASSERTION')throw Object.assign(new Error('Unknown license'),{reason:'LICENSE_UNAVAILABLE'});
  const compared=await http.json(api(item.repository)+`/compare/${item.baseRefSha}...${item.headSha}`);
  const mergeBase=compared.merge_base_commit?.sha;
  if(!exactSha(mergeBase)||compared.commits?.at(-1)?.sha!==item.headSha||!Array.isArray(compared.files)||!compared.files.length||compared.files.length>=300)throw Object.assign(new Error('Incomplete comparison'),{reason:'COMPARISON_INCOMPLETE'});
  if(compared.files.length>100)throw Object.assign(new Error('File count limit'),{reason:'REVIEW_FILE_LIMIT'});
  const diff=diffFor(compared.files);
  if(Buffer.byteLength(diff)>protocol.limits.maxDiffBytes)throw Object.assign(new Error('Diff byte limit'),{reason:'REVIEW_DIFF_LIMIT'});
  const languages={};
  for(const file of compared.files) {const language=sourceLanguage(file.filename);if(language)languages[language]=(languages[language]??0)+file.additions+file.deletions;}
  const primary=Object.keys(languages).sort((a,b)=>languages[b]-languages[a]||a.localeCompare(b))[0];
  if(primary!==item.language)throw Object.assign(new Error('Candidate language differs from changed source'),{reason:'LANGUAGE_MISMATCH'});
  const tree=await http.json(api(item.repository)+`/git/trees/${item.headSha}?recursive=1`);
  if(!Array.isArray(tree.tree))throw new Error('Invalid source inventory');
  const licenses=tree.tree.filter(f=>f.type==='blob'&&f.mode==='100644'&&/^(?:LICENSE(?:[.-][\w.-]+)?|COPYING(?:[.-][\w.-]+)?|NOTICE(?:[.-][\w.-]+)?)$/i.test(f.path)&&f.size<=65536).slice(0,6);
  if(!licenses.length)throw Object.assign(new Error('Pinned license missing'),{reason:'LICENSE_UNAVAILABLE'});
  const notices=[];for(const entry of licenses)notices.push({path:entry.path,text:await http.text(raw(item.repository,item.headSha,entry.path))});
  const changed=new Set(compared.files.map(f=>f.filename));
  const dirs=[...changed].map(f=>path.posix.dirname(f)+'/');
  const eligible=tree.tree.filter(f=>f.type==='blob'&&['100644','100755'].includes(f.mode)&&safePath(f.path)&&!excluded(f.path)&&Number.isSafeInteger(f.size)&&f.size<=protocol.limits.maxFileBytes
    &&(sourceLanguage(f.path)||f.path.endsWith('/go.mod')||f.path==='go.mod'||/\.(?:json|yaml|yml|md|prisma|graphql|proto)$/.test(f.path)));
  const priority=name=>changed.has(name)?0:dirs.some(dir=>name.startsWith(dir))?1:2;
  eligible.sort((a,b)=>priority(a.path)-priority(b.path)||a.path.localeCompare(b.path));
  const inventory=eligible.slice(0,protocol.limits.maxTreeFiles).map(f=>({path:f.path,blobSha:f.sha,size:f.size,mode:f.mode}));
  const contents={};let bytes=0;
  for(const file of inventory) {
    if(Object.keys(contents).length>=protocol.limits.maxSourceFiles)break;
    if(bytes+file.size>protocol.limits.maxSourceBytes)continue;
    const text=await http.text(raw(item.repository,item.headSha,file.path));
    if(text.includes('\0')||Buffer.byteLength(text)>protocol.limits.maxFileBytes)continue;
    const blob=Buffer.from(text);if(require('node:crypto').createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${blob.length}\0`),blob])).digest('hex')!==file.blobSha)throw new Error('Source blob identity mismatch');
    contents[file.path]=text;bytes+=blob.length;
  }
  return {schemaVersion:1,caseId:item.id,repository:item.repository,prNumber:item.prNumber,language:primary,changedLanguages:languages,
    baseSha:mergeBase,headSha:item.headSha,diff,diffSha256:sha(diff),changedPaths:[...changed],
    inventory,contents,sourceHashes:Object.fromEntries(Object.entries(contents).map(([p,t])=>[p,sha(t)])),notices,
    availability:{treeTruncated:Boolean(tree.truncated)||inventory.length!==eligible.length,eligibleFiles:eligible.length,frozenFiles:Object.keys(contents).length,
      missingSourceFiles:inventory.length-Object.keys(contents).length,selection:'Changed files, nearby paths, then path order under frozen limits',sourceBytes:bytes},
    provenance:{url:item.url,mergedAt:item.mergedAt,licenseHint:item.licenseHint,originalDirection:true},groundTruth:'UNADJUDICATED'};
}
async function collect({protocol,split='pilot',manifestFile,store,http,stage='all',limit=50}) {
  validateProtocol(protocol);if(!['pilot','test'].includes(split)||!['discover','snapshot','all'].includes(stage))throw new Error('Invalid collection scope');
  fs.mkdirSync(path.dirname(manifestFile),{recursive:true});
  const manifest=fs.existsSync(manifestFile)?read(manifestFile):initial(protocol,split);
  if(manifest.protocolSha256!==sha(protocol)||manifest.split!==split)throw new Error('Existing manifest belongs to another frozen protocol');
  const save=async()=>{manifest.summary=summary(manifest);writeJson(manifestFile,manifest);};
  const receipt={startedAt:new Date().toISOString(),stage,status:'RUNNING',collectorSha256:sha(['collect.cjs','common.cjs','http.cjs'].map(name=>[name,fs.readFileSync(path.join(__dirname,name),'utf8')]))};manifest.collectionRuns.push(receipt);await save();
  try {
    if(stage!=='snapshot')await discover({protocol,split,manifest,http,save});
    if(stage!=='discover') {
      // Round-robin languages keeps early rate-limited batches diverse.
      const pending=manifest.cases.filter(c=>['CANDIDATE','PENDING'].includes(c.status));
      pending.sort((a,b)=>manifest.cases.filter(c=>c.language===a.language).indexOf(a)-manifest.cases.filter(c=>c.language===b.language).indexOf(b)||a.language.localeCompare(b.language));
      for(const item of pending.slice(0,limit)) {
        const language=protocol.languages.find(lang=>lang.name===item.language);
        const quota=split==='pilot'?language.pilotTarget:Math.floor(language.testTarget*protocol.maxRepositoryShare);
        if(manifest.cases.filter(c=>c.repository===item.repository&&c.status==='FROZEN').length>=quota)continue;
        try {const value=await snapshot({item,protocol,http});item.snapshotSha256=putObject(store,value);item.status='FROZEN';delete item.reason;item.mergeBaseSha=value.baseSha;item.changedLanguages=value.changedLanguages;item.sourceAvailability=value.availability;}
        catch(error){item.reason=error.reason??'SOURCE_COLLECTION_UNAVAILABLE';item.status=['REVIEW_FILE_LIMIT','REVIEW_DIFF_LIMIT','LANGUAGE_MISMATCH','PATCH_UNAVAILABLE','PATCH_INCOMPLETE','SENSITIVE_OR_UNSAFE_PATH','UNSUPPORTED_FILE_STATUS'].includes(item.reason)?'EXCLUDED':'PENDING';if(error instanceof CollectionPause){await save();throw error;}}
        await save();
      }
    }
    receipt.status='FINISHED_BATCH';
  }catch(error){receipt.status=error instanceof CollectionPause?'PAUSED':'ERROR';receipt.reason=error.reason??'COLLECTION_UNAVAILABLE';}
  receipt.finishedAt=new Date().toISOString();receipt.network=http.receipt();await save();return manifest;
}
async function main(argv=process.argv.slice(2)) {
  const opts=cliArgs(argv,['protocol','split','manifest','store','stage','limit','max-requests']);
  const protocol=read(opts.protocol??path.join(__dirname,'protocol.json')),split=opts.split??'pilot';
  const store=path.resolve(opts.store??path.join(root,'.benchmark-datasets','pr-scale'));
  const maxRequests=opts['max-requests']===undefined?protocol.limits.maxRequests:Number(opts['max-requests']);
  const limit=opts.limit===undefined?50:Number(opts.limit);
  if(!Number.isSafeInteger(maxRequests)||maxRequests<1||maxRequests>5000||!Number.isSafeInteger(limit)||limit<1||limit>1000)throw new Error('Invalid collection limits');
  const manifest=await collect({protocol,split,store,manifestFile:path.resolve(opts.manifest??path.join(__dirname,split+'-manifest.json')),http:publicHttp({store,maxRequests,maxBytes:protocol.limits.maxResponseBytes}),stage:opts.stage??'all',limit});
  console.log(JSON.stringify({summary:manifest.summary,lastRun:manifest.collectionRuns.at(-1)},null,2));
  if(manifest.collectionRuns.at(-1).status==='PAUSED')process.exitCode=2;
  if(manifest.collectionRuns.at(-1).status==='ERROR')process.exitCode=1;
}
if(require.main===module)main().catch(()=>{console.error('Collection failed; existing artifacts were preserved.');process.exitCode=1;});
module.exports={collect,discover,snapshot,diffFor,summary,main};
