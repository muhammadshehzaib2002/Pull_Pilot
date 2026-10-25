'use strict';
const fs=require('node:fs');const path=require('node:path');const zlib=require('node:zlib');
const {read,sha,writeJson,getObject,putObject}=require('./common.cjs');const {validateLock}=require('./freeze.cjs');const {validateSnapshot}=require('./snapshot-adapter.cjs');
function bundle(lock,store,out){
 validateLock(lock);const objects=lock.cases.map(c=>{const snapshot=validateSnapshot(getObject(store,c.snapshotSha256));
  if(!snapshot.notices?.length)throw new Error('Cannot distribute a snapshot without its pinned notices');return {sha256:c.snapshotSha256,snapshot};});
 const bytes=zlib.gzipSync(Buffer.from(JSON.stringify({schemaVersion:1,lock,objects})),{level:9});
 fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,bytes,{flag:'wx'});
 const receipt={schemaVersion:1,filename:path.basename(out),sha256:sha(bytes),bytes:bytes.length,cases:objects.length,datasetSha256:lock.datasetSha256,
  licenses:'Individual sources retain their original repository license notices, included in each snapshot. No relicensing is asserted.',groundTruth:'UNADJUDICATED',aiReviews:0};
 writeJson(out+'.receipt.json',receipt);return receipt;
}
function restore(filename,store){
 const bytes=fs.readFileSync(filename);if(bytes.length>128*1024*1024)throw new Error('Bundle too large');
 const data=JSON.parse(zlib.gunzipSync(bytes,{maxOutputLength:256*1024*1024}).toString('utf8'));validateLock(data.lock);
 if(data.schemaVersion!==1||!Array.isArray(data.objects)||data.objects.length!==data.lock.cases.length)throw new Error('Invalid bundle');
 const seen=new Set();for(const object of data.objects){if(seen.has(object.sha256)||sha(object.snapshot)!==object.sha256||!data.lock.cases.some(c=>c.snapshotSha256===object.sha256))throw new Error('Bundle object mismatch');seen.add(object.sha256);validateSnapshot(object.snapshot);}
 for(const object of data.objects)putObject(store,object.snapshot);return data.lock;
}
if(require.main===module){try{const [action,first,store,out]=process.argv.slice(2);if(action==='create'&&out)console.log(JSON.stringify(bundle(read(first),store,out)));else if(action==='restore'&&store)console.log(JSON.stringify({restored:restore(first,store).cases.length}));else throw new Error('Usage: bundle.cjs create lock.json store output.json.gz OR restore bundle.json.gz store');}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={bundle,restore};
