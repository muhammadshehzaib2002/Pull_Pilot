'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');const {PassThrough}=require('node:stream');
const {limitSnapshot,readPlanLimits}=require('./codex-limits.cjs');
test('live quota snapshots keep only numeric windows, never credits or account identifiers',()=>{
 const result=limitSnapshot({rateLimitsByLimitId:{codex:{primary:{usedPercent:68,windowDurationMins:300,resetsAt:123},secondary:{usedPercent:100,windowDurationMins:10080},credits:{balance:'private'}}},account:{email:'private'}});
 assert.equal(result.primary.usedPercent,68);assert.equal(result.exhausted,true);assert.equal(JSON.stringify(result).includes('private'),false);
 assert.throws(()=>limitSnapshot({}),e=>e.reason==='CODEX_PLAN_LIMIT_UNCONFIRMED');
});
test('account monitor only reads limits and never starts inference or redeems credits',async()=>{
 const sent=[];let killed=false;
 const create=(_binary,_args,options)=>{
  assert.equal(options.env.OPENAI_API_KEY,undefined);
  const child=new EventEmitter();child.stdout=new PassThrough();child.stdin=new PassThrough();child.kill=()=>{killed=true;child.emit('exit',0);};
  child.stdin.on('data',bytes=>{for(const line of bytes.toString().trim().split('\n')){const message=JSON.parse(line);sent.push(message.method);
   if(message.method==='initialize')setImmediate(()=>child.stdout.write(JSON.stringify({id:1,result:{}})+'\n'));
   if(message.method==='account/rateLimits/read')setImmediate(()=>child.stdout.write(JSON.stringify({id:2,result:{rateLimits:{primary:{usedPercent:5,windowDurationMins:300}}}})+'\n'));
  }});child.stdin.on('finish',()=>{child.stdout.end();child.emit('exit',0);});return child;
 };
 const value=await readPlanLimits('codex',{create});assert.equal(value.exhausted,false);assert.deepEqual(sent,['initialize','initialized','account/rateLimits/read']);assert.equal(killed,false);
});
