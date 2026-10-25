'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {restore}=require('./bundle.cjs');const {read,sha,getObject}=require('./common.cjs');const {validateSnapshot}=require('./snapshot-adapter.cjs');
test('portable pilot bundle restores every exact snapshot, hash and license offline',t=>{
 const folder=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pullpilot-bundle-')));t.after(()=>{assert.equal(path.dirname(folder),fs.realpathSync(os.tmpdir()));fs.rmSync(folder,{recursive:true,force:true});});
 const filename=path.join(__dirname,'data/pilot-inputs.v1.json.gz'),receipt=read(filename+'.receipt.json');assert.equal(sha(fs.readFileSync(filename)),receipt.sha256);
 const lock=restore(filename,folder);assert.equal(lock.cases.length,receipt.cases);assert.equal(lock.datasetSha256,receipt.datasetSha256);assert.equal(lock.complete,false);
 for(const item of lock.cases){const snapshot=validateSnapshot(getObject(folder,item.snapshotSha256));assert.equal(snapshot.caseId,item.id);assert.ok(snapshot.notices.length);assert.equal(snapshot.groundTruth,'UNADJUDICATED');}
 const first=lock.cases[0];fs.writeFileSync(path.join(folder,'objects',first.snapshotSha256+'.json'),'{}');assert.throws(()=>getObject(folder,first.snapshotSha256),/hash mismatch/);
});
