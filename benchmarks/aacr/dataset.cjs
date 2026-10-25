'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {read,sha,writeJson,safeRepo,safePath,exactSha,cliArgs}=require('../pr-scale/common.cjs');
const upstream=require('./upstream.json');
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function normalize(rows){
 if(!Array.isArray(rows)||!rows.length)throw Error('Expected nonempty AACR array');
 const ids=new Set(),officialIds=new Set();let annotationWarnings=0;
 const instances=rows.map(row=>{
  const match=/^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9]\d*)\/?$/.exec(row.githubPrUrl??'');
  if(!match||!safeRepo(match[1])||!exactSha(row.source_commit)||!exactSha(row.target_commit)||typeof row.project_main_language!=='string'||!Array.isArray(row.comments))throw Error('Invalid AACR identity');
  const id=match[1].replace('/','__')+'@'+row.target_commit;
  const instanceId=match[1].replace('/','__')+'@'+row.target_commit.slice(0,7);
  if(ids.has(id)||officialIds.has(instanceId))throw Error('Duplicate AACR identity');ids.add(id);officialIds.add(instanceId);
  const references=row.comments.map(comment=>{
   if(!safePath(comment.path)||typeof comment.note!=='string'||!comment.note.trim()||!['left','right'].includes(comment.side))throw Error('Invalid AACR reference');
   const validLines=Number.isSafeInteger(comment.from_line)&&comment.from_line>0&&Number.isSafeInteger(comment.to_line)&&comment.to_line>=comment.from_line;
   if(!validLines)annotationWarnings++;
   return {path:comment.path,text:comment.note,side:comment.side,start_line:comment.from_line,end_line:comment.to_line,
    category:comment.category,context:comment.context,is_ai_comment:comment.is_ai_comment,source_model:comment.source_model,
    ...(validLines?{}:{annotationWarning:'UPSTREAM_LINE_RANGE_INVALID_PRESERVED'})};
  });
  return {id,instanceId,repository:match[1],prNumber:Number(match[2]),url:row.githubPrUrl,language:row.project_main_language,
   baseSha:row.source_commit,headSha:row.target_commit,referenceComments:references};
 });
 return {schemaVersion:1,dataset:'AACR-Bench',upstream,instances,summary:{advertisedPRs:upstream.advertisedPRs,actualPRs:instances.length,
  repositories:new Set(instances.map(i=>i.repository)).size,languages:[...new Set(instances.map(i=>i.language))].sort(),
  referenceComments:instances.reduce((n,i)=>n+i.referenceComments.length,0),annotationWarnings}};
}
async function importDataset({store,fetchImpl=fetch}){
 fs.mkdirSync(store,{recursive:true});const rawFile=path.join(store,'positive_samples.json');let bytes;
 if(fs.existsSync(rawFile))bytes=fs.readFileSync(rawFile);
 else{
  const url=`https://raw.githubusercontent.com/${upstream.repository}/${upstream.commit}/${upstream.path}`;
  const response=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw Error('AACR download HTTP '+response.status);
  const chunks=[];let size=0;for await(const chunk of response.body){size+=chunk.length;if(size>8*1024*1024)throw Error('AACR download size limit');chunks.push(chunk);}bytes=Buffer.concat(chunks);
 }
 if(digest(bytes)!==upstream.sha256)throw Error('AACR upstream checksum mismatch');
 const value=normalize(JSON.parse(bytes.toString('utf8')));
 if(!fs.existsSync(rawFile))fs.writeFileSync(rawFile,bytes,{flag:'wx'});
 writeJson(path.join(store,'dataset.json'),value);
 writeJson(path.join(store,'instances.jsonl.receipt.json'),{upstream,datasetSha256:sha(value),summary:value.summary});
 fs.writeFileSync(path.join(store,'instances.jsonl'),value.instances.map(item=>JSON.stringify({instance_id:item.instanceId,repo:item.repository,
  base_commit:item.baseSha,head_commit:item.headSha,clone_url:`https://github.com/${item.repository}.git`,
  reference_comments:item.referenceComments.map(({path,text,start_line,end_line,side})=>({path,text,start_line,end_line,side}))})).join('\n')+'\n');
 return value;
}
async function main(){const opts=cliArgs(process.argv.slice(2),['store']);const value=await importDataset({store:path.resolve(opts.store??'.benchmark-datasets/aacr')});console.log(JSON.stringify(value.summary,null,2));}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={normalize,importDataset,digest};
