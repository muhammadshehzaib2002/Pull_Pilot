'use strict';
const path=require('node:path');
const {read,writeJson,cliArgs}=require('../pr-scale/common.cjs');
const {runCodex,summary}=require('./codex.cjs');
const client=require('./claude-client.cjs');
const root=path.resolve(__dirname,'../..');
const CLAUDE={id:'claude',prefix:'CLAUDE_CODE',provider:'CLAUDE',workflow:'CLAUDE_CODE_PLAN_DELEGATED_FIXED_CONTEXT',
 authentication:'claude.ai',billingMode:'CLAUDE_CODE_PLAN',...client,
 clientFiles:['claude-client.cjs','codex-output-schema.json'],runtimeFiles:['codex.cjs','claude.cjs','claude-client.cjs','codex-output-schema.json'],
 note:'Uses Claude Code subscription sign-in without provider API keys or .env.benchmark. Remaining allowance is unknown; stops on CLI-reported limits. Account-level extra usage settings still apply: disable extra usage in Claude before running if you want a subscription-only spending boundary. Token counts are not an API invoice.'};
function runClaude(options){return runCodex({...options,agent:CLAUDE,binary:options.binary??client.findBinary()});}
function claudeSummary(dataset,manifest,run){return summary(dataset,manifest,run,CLAUDE);}
async function main(){
 const opts=cliArgs(process.argv.slice(2),['store','out','mode','model','max-cases','max-sessions','claude','continue-from','verify-findings','cases','context','missing-code','investigate']);
 if(opts['missing-code']!==undefined&&!['true','false'].includes(opts['missing-code']))throw Error('Use --missing-code true or false');
 if(opts.investigate!==undefined&&!['true','false'].includes(opts.investigate))throw Error('Use --investigate true or false');
 if(opts['verify-findings']!==undefined&&!['true','false'].includes(opts['verify-findings']))throw Error('Use --verify-findings true or false');
 if(!opts.out||!opts.model)throw Error('Require --out directory --model Claude-model');
 const {ensureBuilt}=require('../run.cjs');ensureBuilt();
 const store=path.resolve(opts.store??'.benchmark-datasets/aacr'),out=path.resolve(opts.out);
 const priorRun=opts['continue-from']?read(opts['continue-from']):undefined;
 if(priorRun&&path.resolve(opts['continue-from'])===path.join(out,'claude-run.json'))throw Error('Continuation requires a new output directory');
 const value=await runClaude({store,out,model:opts.model,mode:opts.mode??'plan',maxCases:Number(opts['max-cases']??5),maxSessions:Number(opts['max-sessions']??10),
  ...(opts.claude?{binary:opts.claude}:{}),backend:file=>require(path.join(root,'apps/backend/dist',file)),priorRun,verifyFindings:opts['verify-findings']==='true',
  // --cases <file>: a JSON array of case IDs to review instead of the first --max-cases.
  ...(opts.cases?{caseIds:read(opts.cases)}:{}),
  // --context product: product context selection instead of the frozen four files; --missing-code true: the verifier's second check.
  contextMode:opts.context??'prepared',missingCode:opts['missing-code']==='true',
  // --investigate true: the product's read-only find/search/read loop (on by default in hosted reviews); needs --context product.
  investigate:opts.investigate==='true'});
 writeJson(path.join(out,'claude-summary.json'),value);writeJson(path.join(out,'claude-coverage.json'),value.coverage);
 if(value.status!=='PLANNED_ONLY'){
  const run=read(path.join(out,'claude-run.json')),dataset=read(path.join(store,'dataset.json'));
  writeJson(path.join(out,'claude-judge-packet.json'),{schemaVersion:1,workflow:value.workflow,runId:run.id,cohortHash:run.cohortHash,
   instructions:'Evaluation only: semantically verify findings against upstream references. No automated accuracy claim.',
   trials:run.results.map(r=>({caseId:r.caseId,status:r.status,findings:r.findings,referenceComments:dataset.instances.find(i=>i.id===r.caseId).referenceComments}))});
 }
 console.log(JSON.stringify({...value,coverage:undefined},null,2));if(value.status==='PARTIAL')process.exitCode=2;
}
if(require.main===module)main().catch(error=>{console.error(/^CLAUDE_CODE_[A-Z_]+$/.test(error.reason??'')?error.reason:'Claude benchmark stopped; inspect configuration and saved receipts. No API-key fallback was attempted.');process.exitCode=1;});
module.exports={runClaude,claudeSummary,CLAUDE};
