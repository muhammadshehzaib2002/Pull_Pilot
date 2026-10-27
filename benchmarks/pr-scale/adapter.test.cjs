'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const path=require('node:path');const crypto=require('node:crypto');
const {sha}=require('./common.cjs');const {snapshotSource,trialContext,investigationForGroup}=require('./snapshot-adapter.cjs');
const backend=file=>require(path.resolve(__dirname,'../../apps/backend/dist',file));
function fixture() {
 const contents={'src/pay.ts':'export const pay = 2;','src/routes.ts':"import {pay} from './pay';\nexport const route = pay;",'private.ts':'DO_NOT_SEND_PRIVATE_CONTEXT'};
 const inventory=Object.entries(contents).map(([name,content])=>({path:name,blobSha:crypto.createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0`+content).digest('hex'),size:Buffer.byteLength(content),mode:'100644'}));
 const diff='diff --git a/src/pay.ts b/src/pay.ts\n--- a/src/pay.ts\n+++ b/src/pay.ts\n@@ -1 +1 @@\n-export const pay = 1;\n+export const pay = 2;\n';
 return {schemaVersion:1,caseId:'case',repository:'a/b',language:'TypeScript',baseSha:'a'.repeat(40),headSha:'b'.repeat(40),diff,diffSha256:sha(diff),changedPaths:['src/pay.ts'],contents,sourceHashes:Object.fromEntries(Object.entries(contents).map(([p,s])=>[p,sha(s)])),inventory,
 availability:{treeTruncated:false,missingSourceFiles:0},privateAnswers:'THIS_LABEL_IS_NEVER_MODEL_CONTEXT'};
}
const config=()=>({...backend('services/config.service.js').DEFAULT_AIPR_CONFIG,ignore:['private.ts']});
test('snapshot reads stay pinned and cannot expose labels or other commits',async()=>{
 const snapshot=fixture(),source=snapshotSource(snapshot),signal=new AbortController().signal;
 assert.equal(await source.github.getFileContent('a','b','labels.json',snapshot.headSha,signal),null);
 await assert.rejects(source.github.getTree('a','b','newer-head',signal),/outside frozen/);
 const options=investigationForGroup({snapshot,backend,source,ignore:['private.ts'],signal});
 const read=await options.execute('read_file',{path:'src/pay.ts'},signal);assert.match(read.content,/pay = 2/);assert.ok(!read.content.includes('PRIVATE_CONTEXT'));
 const denied=await options.execute('read_file',{path:'../labels.json'},signal);assert.equal(denied.isError,true);
});
test('candidate uses production unchanged-caller discovery and baseline uses only frozen prepared context',async()=>{
 const snapshot=fixture(),signal=new AbortController().signal;
 const baseline=await trialContext({snapshot,backend,config:config(),variant:'baseline',signal});
 assert.equal(baseline.source.counters.treeReads,0);assert.ok(!JSON.stringify(baseline.context).includes('DO_NOT_SEND'));
 const candidate=await trialContext({snapshot,backend,config:config(),variant:'investigation',signal});
 assert.ok(candidate.context.files.some(f=>f.path==='src/routes.ts'));assert.equal(candidate.context.discovery.headSha,snapshot.headSha);
 assert.ok(candidate.source.counters.treeReads>0);assert.ok(!JSON.stringify(candidate.context).includes(snapshot.privateAnswers));
});
test('missing frozen source is partial evidence, not permission to fetch current network code',async()=>{
 const snapshot=fixture();delete snapshot.contents['src/routes.ts'];delete snapshot.sourceHashes['src/routes.ts'];snapshot.availability.missingSourceFiles=1;
 const signal=new AbortController().signal;const candidate=await trialContext({snapshot,backend,config:config(),variant:'investigation',signal});
 assert.equal(candidate.context.discovery.status,'PARTIAL');assert.ok(candidate.source.counters.missingReads>0);
 const options=investigationForGroup({snapshot,backend,source:candidate.source,ignore:[],signal});
 const read=await options.execute('read_file',{path:'src/routes.ts'},signal);assert.equal(read.partial,true);
});
test('edited source and cancellation reject safely',async()=>{
 const snapshot=fixture();snapshot.contents['src/pay.ts']='newer source';assert.throws(()=>snapshotSource(snapshot),/Invalid frozen source/);
 const stopped=new AbortController();stopped.abort();await assert.rejects(trialContext({snapshot:fixture(),backend,config:config(),variant:'investigation',signal:stopped.signal}));
});

test('frozen missing bodies remain disclosed without starving available changed-file reads',async()=>{
 const snapshot=fixture();
 for(let i=0;i<40;i++)snapshot.inventory.push({path:`a${i}.ts`,blobSha:'c'.repeat(40),size:10,mode:'100644'});
 snapshot.availability.missingSourceFiles=40;
 const source=snapshotSource(snapshot),signal=new AbortController().signal;
 const tools=investigationForGroup({snapshot,backend,source,ignore:['private.ts'],signal});
 const result=await tools.execute('search_code',{query:'pay'},signal);
 const data=JSON.parse(result.content).data;
 assert.ok(data.matches.some(m=>m.path==='src/pay.ts'));
 assert.equal(data.unavailableFiles,40);assert.equal(result.partial,true);assert.equal(source.counters.missingReads,0);
 const read=await tools.execute('read_file',{path:'src/pay.ts',startLine:1,endLine:1},signal);
 assert.match(read.content,/export const pay = 2/);
});
module.exports={fixture,backend};
