'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { sha, read, writeJson } = require('./common.cjs');
class CollectionPause extends Error { constructor(reason) { super(reason); this.reason=reason; } }

/** Public GETs only. No dotenv, customer vault, GH_TOKEN or git credentials. */
function publicHttp({ store, maxRequests=55, maxNetworkRequests=1600, maxBytes=8*1024*1024, fetchImpl=fetch }) {
  const cache=path.join(store,'http'); fs.mkdirSync(cache,{recursive:true});
  let requests=0, networkRequests=0, remaining=null, resetAt=null;
  async function get(url, json) {
    const parsed=new URL(url);
    if(parsed.protocol!=='https:' || parsed.username || parsed.password || !['api.github.com','raw.githubusercontent.com'].includes(parsed.hostname)) throw new Error('Unsupported public collection endpoint');
    const filename=path.join(cache,sha([url,json])+'.json');
    if(fs.existsSync(filename)) return read(filename).value;
    const api=parsed.hostname==='api.github.com';
    if(networkRequests>=maxNetworkRequests || api && (requests>=maxRequests || remaining===0)) throw new CollectionPause('REQUEST_BUDGET_OR_RATE_LIMIT');
    networkRequests++; if(api) requests++;
    const response=await fetchImpl(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'User-Agent':'PullPilot-public-quality-benchmark','Accept':json===true?'application/vnd.github+json':json==='bytes'?'application/octet-stream':'text/plain','X-GitHub-Api-Version':'2022-11-28'}});
    if(api && response.headers.get('x-ratelimit-remaining')!==null) {
      remaining=Number(response.headers.get('x-ratelimit-remaining')); resetAt=response.headers.get('x-ratelimit-reset');
    }
    if([403,429].includes(response.status)) throw new CollectionPause('GITHUB_RATE_LIMIT_OR_ACCESS_DENIED');
    if(!response.ok) throw Object.assign(new Error('Public source unavailable'),{reason:'HTTP_'+response.status});
    const declared=Number(response.headers.get('content-length'));
    if(declared>maxBytes) { await response.body?.cancel(); throw Object.assign(new Error('Response too large'),{reason:'RESPONSE_LIMIT'}); }
    const chunks=[]; let bytes=0;
    for await(const chunk of response.body) {
      bytes+=chunk.length; if(bytes>maxBytes) throw Object.assign(new Error('Response too large'),{reason:'RESPONSE_LIMIT'});
      chunks.push(chunk);
    }
    const body=Buffer.concat(chunks),text=body.toString('utf8'); const value=json==='bytes'?body.toString('base64'):json?JSON.parse(text):text;
    writeJson(filename,{url,json,value}); return value;
  }
  return { json:url=>get(url,true), text:url=>get(url,false), bytes:async url=>Buffer.from(await get(url,'bytes'),'base64'), receipt:()=>({apiRequests:requests,networkRequests,remaining,resetAt}) };
}
module.exports={publicHttp,CollectionPause};
