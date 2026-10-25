'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const crypto=require('node:crypto');
const {collect,diffFor}=require('./collect.cjs');const {read,sha,getObject,validateProtocol}=require('./common.cjs');const {publicHttp}=require('./http.cjs');
const head='b'.repeat(40),base='a'.repeat(40),merge='c'.repeat(40);
function fixture(t) {
 const store=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pullpilot-dataset-')));
 t.after(()=>{assert.equal(path.dirname(store),fs.realpathSync(os.tmpdir()));fs.rmSync(store,{recursive:true,force:true});});
 const protocol={schemaVersion:1,seed:'test',cutoff:'2026-10-24T23:59:59Z',maxRepositoryShare:.2,pilotTarget:2,testTarget:10,
 languages:[{name:'Python',pilotTarget:2,testTarget:10,pilotRepositories:['dev/project'],testRepositories:['a/a','b/b','c/c','d/d','e/e']}],limits:{maxPagesPerRepository:1,maxDiffBytes:65536,maxFileBytes:65536,maxSourceBytes:100000,maxSourceFiles:24,maxTreeFiles:100}};
 const content='def pay():\n    return 2\n';const blob=crypto.createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0`+content).digest('hex');
 const calls=[];
 const http={json:async url=>{calls.push(url);if(url.includes('/pulls?'))return [1,2].map(number=>({number,merged_at:'2026-10-20T00:00:00Z',state:'closed',base:{sha:base,repo:{private:false,license:{spdx_id:'MIT'}}},head:{sha:head},body:'SECRET ANSWER MUST NOT ENTER SNAPSHOT'}));
 if(url.includes('/compare/'))return {merge_base_commit:{sha:merge},commits:[{sha:head}],files:[{filename:'pay.py',status:'modified',patch:'@@ -1,2 +1,2 @@\n def pay():\n-    return 1\n+    return 2',additions:1,deletions:1}]};
 if(url.includes('/git/trees/'))return {truncated:false,tree:[{path:'LICENSE',type:'blob',mode:'100644',size:11,sha:'l'},{path:'pay.py',type:'blob',mode:'100644',size:Buffer.byteLength(content),sha:blob}]};throw new Error('Unexpected URL');},text:async url=>url.endsWith('/LICENSE')?'MIT License':content,receipt:()=>({mock:true})};
 return {protocol,store,manifestFile:path.join(store,'manifest.json'),http,calls};
}
test('protocol totals are 1000 final PRs and 50 disjoint pilot PRs',()=>{
 const protocol=validateProtocol(read(path.join(__dirname,'protocol.json')));assert.equal(protocol.testTarget,1000);assert.equal(protocol.pilotTarget,50);
 const bad=structuredClone(protocol);bad.languages[0].testRepositories[0]=bad.languages[0].pilotRepositories[0];assert.throws(()=>validateProtocol(bad),/disjoint/);
});
test('real-direction snapshots pin merge base, head, Git blob identity and withhold PR answers',async t=>{
 const f=fixture(t);const result=await collect({...f});assert.equal(result.summary.frozen,2);
 const snapshot=getObject(f.store,result.cases[0].snapshotSha256);assert.equal(snapshot.baseSha,merge);assert.equal(snapshot.headSha,head);assert.match(snapshot.diff,/-    return 1\n\+    return 2/);
 assert.equal(snapshot.contents['pay.py'],'def pay():\n    return 2\n');assert.ok(!JSON.stringify(snapshot).includes('SECRET ANSWER'));
 assert.equal(snapshot.groundTruth,'UNADJUDICATED');assert.equal(result.summary.aiReviews,0);
 const before=f.calls.length;await collect({...f});assert.equal(f.calls.length,before,'completed snapshots are not fetched again');
 fs.appendFileSync(path.join(f.store,'objects',result.cases[0].snapshotSha256+'.json'),'x');assert.throws(()=>getObject(f.store,result.cases[0].snapshotSha256));
});
test('truncated patches, unsafe paths and unknown licenses do not become frozen reviews',async t=>{
 assert.throws(()=>diffFor([{filename:'../escape.py',status:'modified',patch:'x'}]),/path/);
 assert.throws(()=>diffFor([{filename:'x.py',status:'modified',patch:'@@ -1 +1 @@\n-a\n+b',additions:2,deletions:1}]),/Incomplete/);
 const f=fixture(t);const real=f.http.json;f.http.json=async url=>{const value=await real(url);if(url.includes('/pulls?'))for(const p of value)p.base.repo.license=null;return value;};
 const result=await collect({...f});assert.equal(result.summary.frozen,0);assert.ok(result.cases.every(c=>c.reason==='LICENSE_UNAVAILABLE'));
});
test('public HTTP caches completed reads and stops on rate limits without loading credentials',async t=>{
 const f=fixture(t);let calls=0;const http=publicHttp({store:f.store,maxRequests:1,fetchImpl:async(_url,options)=>{calls++;assert.equal(options.headers.Authorization,undefined);return new Response('{"ok":true}',{headers:{'x-ratelimit-remaining':'0'}});}});
 assert.deepEqual(await http.json('https://api.github.com/repos/a/b'),{ok:true});await http.json('https://api.github.com/repos/a/b');assert.equal(calls,1);
 await assert.rejects(http.json('https://api.github.com/repos/a/c'),/BUDGET_OR_RATE/);await assert.rejects(http.text('https://example.com/secret'),/Unsupported/);
});
test('an unavailable repository is recorded without discarding other candidate snapshots',async t=>{
 const f=fixture(t);f.protocol.languages[0].pilotRepositories.push('missing/repo');
 const original=f.http.json;f.http.json=async url=>{if(url.includes('/repos/missing/repo/'))throw Object.assign(new Error('not found'),{reason:'HTTP_404'});return original(url);};
 const result=await collect({...f});assert.equal(result.summary.frozen,2);assert.equal(result.repositories.find(r=>r.repository==='missing/repo').status,'UNAVAILABLE');
});
