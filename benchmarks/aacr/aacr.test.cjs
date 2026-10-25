'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {normalize,importDataset}=require('./dataset.cjs');const {git,repositoryDirectory,snapshotFromGit,gitSource,ensureChangedBlobs}=require('./git-source.cjs');
const {selection,makeLock,byRepository}=require('./prepare.cjs');const {exportReview,nextBatch}=require('./run.cjs');const {sha,putObject}=require('../pr-scale/common.cjs');
const {runPaired}=require('../pr-scale/run.cjs');
const {runGitNetwork}=require('./git-network.cjs');
const {publicHttp}=require('../pr-scale/http.cjs');
const {buildStatus}=require('./status.cjs');
function temporary(t){const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pullpilot-aacr-')));t.after(()=>{assert.equal(path.dirname(dir),fs.realpathSync(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});return dir;}
const row=()=>({githubPrUrl:'https://github.com/a/b/pull/1',project_main_language:'TypeScript',source_commit:'a'.repeat(40),target_commit:'b'.repeat(40),comments:[{path:'app.ts',note:'This must never reach the model',side:'left',from_line:1,to_line:1,category:'Code Defect',context:'Repo'}]});
function fixture(t){
 const store=temporary(t),directory=repositoryDirectory(store,'a/b');fs.mkdirSync(directory,{recursive:true});git(directory,['init','--quiet','.']);
 fs.writeFileSync(path.join(directory,'LICENCE'),'MIT\nBenchmark test fixture\n');
 for(let i=0;i<30;i++)fs.writeFileSync(path.join(directory,`z${String(i).padStart(2,'0')}.ts`),`export const value${i} = ${i};\n`);
 fs.writeFileSync(path.join(directory,'app.ts'),'export const value = 1;\n');git(directory,['add','.']);
 const commit=message=>git(directory,['-c','user.name=Benchmark Test','-c','user.email=benchmark@example.invalid','commit','--quiet','-m',message]);
 commit('base');const baseSha=git(directory,['rev-parse','HEAD']).toString().trim();
 fs.writeFileSync(path.join(directory,'app.ts'),'export const value = 2;\n');
 // A symlink mode is inserted via the Git index, portable even without OS symlink permissions.
 const blob=git(directory,['rev-parse',baseSha+':app.ts']).toString().trim();git(directory,['update-index','--add','--cacheinfo',`120000,${blob},unsafe.ts`]);
 git(directory,['add','app.ts']);commit('head');const headSha=git(directory,['rev-parse','HEAD']).toString().trim();
 const data=row();data.source_commit=baseSha;data.target_commit=headSha;const dataset=normalize([data]);const item=dataset.instances[0];
 const snapshot=snapshotFromGit(directory,item),snapshotSha256=putObject(store,snapshot);
 const fields={schemaVersion:1,upstream:dataset.upstream,target:1,complete:true,cases:[{...item,referenceComments:undefined,snapshotSha256}]};
 const lock={...fields,datasetSha256:sha(fields)};return {store,directory,dataset,item,snapshot,lock,backend:file=>require(path.resolve(__dirname,'../../apps/backend/dist',file))};
}
test('AACR preserves exact directions, references and real counts without padding to 200',()=>{
 const data=normalize([row()]);assert.equal(data.summary.actualPRs,1);assert.equal(data.summary.advertisedPRs,200);
 assert.equal(data.instances[0].baseSha,'a'.repeat(40));assert.equal(data.instances[0].referenceComments[0].side,'left');
 const invalid=row();invalid.comments[0].from_line=0;assert.equal(normalize([invalid]).summary.annotationWarnings,1);
 assert.throws(()=>normalize([row(),row()]),/Duplicate/);const unsafe=row();unsafe.githubPrUrl='https://evil.example/a/b/pull/1';assert.throws(()=>normalize([unsafe]),/identity/);
});
test('bad dataset bytes fail checksum before import or network credential use',async t=>{
 const store=temporary(t);fs.writeFileSync(path.join(store,'positive_samples.json'),'[]');let fetched=false;
 await assert.rejects(importDataset({store,fetchImpl:async()=>{fetched=true;}}),/checksum/);assert.equal(fetched,false);assert.equal(fs.existsSync(path.join(store,'dataset.json')),false);
});
test('selection is deterministic and based on metadata rather than reference findings',()=>{
 const first=normalize([row()]).instances[0];const second={...first,id:'second',language:'C',referenceComments:[]};
 assert.deepEqual(selection([first,second]).map(i=>i.id),selection([second,{...first,referenceComments:[]}]).map(i=>i.id));
});
test('Git source can read beyond initial 24 bodies, excludes symlinks, and rejects other commits',async t=>{
 const f=fixture(t);assert.equal(Object.keys(f.snapshot.contents).length,24);assert.equal(f.snapshot.contents['z29.ts'],undefined);
 assert.equal(f.snapshot.inventory.some(i=>i.path==='unsafe.ts'),false);
 const source=gitSource(f.store,f.snapshot);assert.match(await source.github.getFileContent('a','b','z29.ts',f.item.headSha),/value29/);
 assert.equal(await source.github.getFileContent('a','b','../dataset.json',f.item.headSha),null);
 await assert.rejects(source.github.getFileContent('a','b','app.ts',f.item.baseSha),/outside/);
 assert.match(f.snapshot.diff,/-export const value = 1/);assert.match(f.snapshot.diff,/\+export const value = 2/);
});
test('additional cached source never expands or invalidates a frozen review namespace',async t=>{
 const f=fixture(t),snapshot={...f.snapshot,inventory:f.snapshot.inventory.filter(file=>file.path!=='z29.ts'),availability:{...f.snapshot.availability,treeTruncated:true}};
 const source=gitSource(f.store,snapshot),tree=await source.github.getTree('a','b',snapshot.headSha);
 assert.equal(tree.files.some(file=>file.path==='z29.ts'),false);
 assert.equal(await source.github.getFileContent('a','b','z29.ts',snapshot.headSha),null);
 assert.match(await source.github.getFileContent('a','b','app.ts',snapshot.headSha),/value = 2/);
});
test('range preparation excludes unrelated base-branch commits using the true common ancestor',t=>{
 const f=fixture(t);git(f.directory,['checkout','--quiet','--detach',f.item.baseSha]);
 fs.writeFileSync(path.join(f.directory,'unrelated.ts'),'export const unrelated = true;\n');git(f.directory,['add','unrelated.ts']);
 git(f.directory,['-c','user.name=Benchmark Test','-c','user.email=benchmark@example.invalid','commit','--quiet','-m','base branch advances']);
 const sourceCommit=git(f.directory,['rev-parse','HEAD']).toString().trim();
 const snapshot=snapshotFromGit(f.directory,{...f.item,baseSha:sourceCommit});
 assert.equal(snapshot.baseSha,f.item.baseSha);assert.equal(snapshot.provenance.sourceCommit,sourceCommit);
 assert.equal(snapshot.changedPaths.includes('unrelated.ts'),false);assert.equal(snapshot.diff.includes('unrelated.ts'),false);
});
test('a missing large changed blob is reconstructed only from hash-verified pinned raw text',async t=>{
 const f=fixture(t);const large='export const value = 1;\n'.repeat(4000),updated=large.replace('value = 1','value = 2');
 const commit=message=>git(f.directory,['-c','user.name=Benchmark Test','-c','user.email=benchmark@example.invalid','commit','--quiet','-am',message]);
 fs.writeFileSync(path.join(f.directory,'large.ts'),large);git(f.directory,['add','large.ts']);commit('large base');const baseSha=git(f.directory,['rev-parse','HEAD']).toString().trim();
 fs.writeFileSync(path.join(f.directory,'large.ts'),updated);commit('small edit');const headSha=git(f.directory,['rev-parse','HEAD']).toString().trim();
 const blob=git(f.directory,['rev-parse',headSha+':large.ts']).toString().trim(),objectFile=path.join(f.directory,'.git','objects',blob.slice(0,2),blob.slice(2));
 assert.ok(path.resolve(objectFile).startsWith(f.directory+path.sep));fs.unlinkSync(objectFile);
 await ensureChangedBlobs(f.directory,{...f.item,headSha},baseSha,{text:async url=>{assert.ok(url.includes('/'+headSha+'/large.ts'));return updated;}});
 assert.equal(git(f.directory,['cat-file','blob',blob]).toString(),updated);
 fs.unlinkSync(objectFile);await assert.rejects(ensureChangedBlobs(f.directory,{...f.item,headSha},baseSha,{text:async()=> 'wrong body'}),error=>error.reason==='BLOB_IDENTITY_MISMATCH');
});
test('production paired mock runs use Git context without reference leakage and retain pending dataset coverage',async t=>{
 const f=fixture(t);let prompts='';const {mockProvider}=require('../pr-scale/run.cjs');const mock=mockProvider(f.backend);
 const provider={analyzeCode:async(...args)=>{prompts+=JSON.stringify(args.slice(0,3));return mock.analyzeCode(...args);}};
 const run=await runPaired({...f,provider,out:path.join(f.store,'run'),maxRequests:100,mode:'mock',sourceFactory:s=>gitSource(f.store,s),sourceRecipe:'aacr-test'});
 assert.equal(run.results.length,2);assert.equal(run.qualityEligible,false);assert.ok(run.results.every(r=>r.status!=='ERROR'));
 assert.equal(prompts.includes('This must never reach the model'),false);
 const extra={...f.dataset.instances[0],id:'unprepared',instanceId:'unprepared'};
 const dataset={...f.dataset,instances:[...f.dataset.instances,extra]};
 const summary=exportReview({...f,dataset,run,out:path.join(f.store,'run'),preparation:{cases:[{id:'unprepared',status:'ERROR',reason:'REVIEW_DIFF_LIMIT'}]}});
 assert.equal(summary.actualModelRequests,0);assert.equal(summary.precision,null);assert.equal(summary.attemptedPRs,1);
 assert.equal(summary.availablePRs,2);assert.equal(summary.preparationErrors,1);assert.equal(summary.statuses.baseline.UNAVAILABLE,1);
 const coverage=JSON.parse(fs.readFileSync(path.join(f.store,'run','aacr-coverage.json')));assert.equal(coverage.find(c=>c.id==='unprepared').preparationReason,'REVIEW_DIFF_LIMIT');
});
test('prepared locks reject swapped snapshots and Git inputs cannot silently fall back to bounded JSON',async t=>{
 const f=fixture(t),manifest={upstream:f.dataset.upstream,cases:[{...f.item,status:'FROZEN',snapshotSha256:f.lock.cases[0].snapshotSha256,headSha:'c'.repeat(40)}]};
 assert.throws(()=>makeLock(manifest,f.store),/identity/);
 const {trialContext}=require('../pr-scale/snapshot-adapter.cjs');
 await assert.rejects(trialContext({snapshot:f.snapshot,backend:f.backend,variant:'investigation',config:{},signal:AbortSignal.timeout(1000)}),/pinned source adapter/);
});
test('next paid batch excludes reviewed PRs and deducts their conservative cost from the same approval',()=>{
 const rates={models:{'GEMINI:flash':{inputPerMillion:1,outputPerMillion:2}}};
 const cohort={mode:'live',providerName:'GEMINI',model:'flash',pricing:rates};const previous={id:'prior',cohort,cohortHash:sha(cohort),results:[{caseId:'done',groups:[{status:'COMPLETE',requests:1}],usage:[{provider:'GEMINI',model:'flash',inputTokens:1000000,outputTokens:0,cachedInputTokens:null,cacheWriteTokens:0}]}]};
 const lock={cases:[{id:'done'},{id:'new'}],target:2};const opts={lock,previous,mode:'live',providerName:'GEMINI',model:'flash',rates,maxUsd:5};
 const batch=nextBatch(opts);assert.equal(batch.maxUsd,4);assert.deepEqual(batch.lock.cases,[{id:'new'}]);assert.equal(batch.precedingSpend.upperBoundUsd,1);
 assert.throws(()=>nextBatch({...opts,maxUsd:1}),/threshold/);
 previous.results[0].usage[0].outputTokens=null;assert.throws(()=>nextBatch(opts),/cannot be bounded/);
});
test('bounded parallel preparation never mutates one repository from two workers',async()=>{
 let active=0,maximum=0;const repositories=new Set(),completed=[];
 await byRepository([{repository:'a/b',id:1},{repository:'c/d',id:2},{repository:'a/b',id:3},{repository:'e/f',id:4}],2,async item=>{
  assert.equal(repositories.has(item.repository),false);repositories.add(item.repository);maximum=Math.max(maximum,++active);
  await new Promise(resolve=>setTimeout(resolve,5));completed.push(item.id);active--;repositories.delete(item.repository);
 });
 assert.equal(maximum,2);assert.equal(completed.length,4);assert.ok(completed.indexOf(1)<completed.indexOf(3));
});
test('Git network timeout kills the owned process tree before recording a timeout',async()=>{
 let terminated=false,optionsSeen;
 const child={pid:12345};
 await assert.rejects(runGitNetwork(['fetch'],{}, {timeoutMs:5,execute:(_command,_args,options)=>{optionsSeen=options;return child;},terminate:value=>{assert.equal(value,child);terminated=true;}}),error=>error.reason==='GIT_FETCH_TIMEOUT');
 assert.equal(terminated,true);assert.equal(optionsSeen.timeout,0);
});
test('bounded public raw reads preserve binary identity through the local cache',async t=>{
 const store=temporary(t),expected=Buffer.from([0,255,10,128]);let calls=0;
 const http=publicHttp({store,maxBytes:8,fetchImpl:async()=>{calls++;return new Response(expected);}}),url='https://raw.githubusercontent.com/a/b/'+'a'.repeat(40)+'/asset.png';
 assert.deepEqual(await http.bytes(url),expected);assert.deepEqual(await http.bytes(url),expected);assert.equal(calls,1);
});
test('timeout cleanup removes its own new shallow lock and preserves preexisting locks',async t=>{
 const store=temporary(t),cwd=path.join(store,'repo.git');fs.mkdirSync(cwd);const lock=path.join(cwd,'shallow.lock');
 const execute=()=>{fs.writeFileSync(lock,'own fetch');return {pid:12345};};
 await assert.rejects(runGitNetwork(['fetch'],{cwd},{timeoutMs:5,execute,terminate:()=>true}),error=>error.reason==='GIT_FETCH_TIMEOUT');assert.equal(fs.existsSync(lock),false);
 fs.writeFileSync(lock,'preexisting');
 await assert.rejects(runGitNetwork(['fetch'],{cwd},{timeoutMs:5,execute:()=>({pid:12345}),terminate:()=>true}),error=>error.reason==='GIT_FETCH_TIMEOUT');assert.equal(fs.readFileSync(lock,'utf8'),'preexisting');
});
test('public status preserves failed unmetered requests as unknown cost and rejects double-counted runs',t=>{
 const f=fixture(t),cohort={providerName:'GROQ',model:'test-model',mode:'live',pricing:{models:{}}};
 const run={id:'test-run',cohort,cohortHash:sha(cohort),status:'PARTIAL',stopReason:'UNCONFIRMED_COST',results:[{caseId:f.item.id,variant:'baseline',snapshotSha256:f.lock.cases[0].snapshotSha256,status:'ERROR',reason:'ai-invalid-request',httpStatus:413,groups:[{status:'DISPATCH_RESERVED',reservation:1}],usage:[],findings:[]}]};
 const opts={...f,runs:[run],manifest:{summary:{total:1,frozen:1,errors:0,pending:0},cases:[{id:f.item.id,status:'FROZEN'}]}};
 const value=buildStatus(opts),model=value.models['GROQ:test-model'];
 assert.equal(model.entireRunPriceUpperBoundUsd,null);assert.equal(model.reportedInputTokens,null);assert.equal(model.precision,null);
 assert.equal(value.coverage[0].reviews['GROQ:test-model'].baseline,'ERROR');assert.equal(value.coverage[0].reviews['GROQ:test-model'].investigation,'PENDING');
 assert.throws(()=>buildStatus({...opts,runs:[run,run]}),/Overlapping/);
});
