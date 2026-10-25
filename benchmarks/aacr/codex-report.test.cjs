'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {sha}=require('../pr-scale/common.cjs');const {buildReport,markdown}=require('./codex-report.cjs');
test('published Codex coverage preserves unknown usage, reference isolation and quota privacy',()=>{
 const upstream={sha256:'dataset'},fields={upstream,cases:[{id:'pr',snapshotSha256:'source'}]},lock={...fields,datasetSha256:sha(fields)};
 const cohort={workflow:'CODEX_PLAN_DELEGATED_FIXED_CONTEXT',authentication:'chatgpt',apiKeyFallback:false,datasetSha256:lock.datasetSha256,model:'gpt-6.1-sol'};
 const run={id:'run',cohort,cohortHash:sha(cohort),status:'PARTIAL',stopReason:'CODEX_TIMEOUT_UNCONFIRMED',planned:[{caseId:'pr',snapshotSha256:'source'}],sessionsStarted:1,
  planLimitSnapshots:[{privateQuota:'DO_NOT_PUBLISH'}],results:[{caseId:'pr',status:'ERROR',reason:'CODEX_TIMEOUT_UNCONFIRMED',groups:[{id:'group',status:'FAILED'}],usage:[],findings:[]}]};
 const options={dataset:{upstream,instances:[{id:'pr',referenceComments:[{note:'HIDDEN_REFERENCE'}]}]},manifest:{summary:{frozen:1},cases:[{id:'pr',status:'FROZEN'}]},lock,run};
 const value=buildReport(options);assert.equal(value.unconfirmedSessions,1);assert.equal(value.totalInputTokens,null);assert.equal(value.failedPRs,1);assert.equal(value.precision,null);
 const output=JSON.stringify(value)+markdown(value);assert.equal(output.includes('DO_NOT_PUBLISH'),false);assert.equal(output.includes('HIDDEN_REFERENCE'),false);
 assert.throws(()=>buildReport({...options,run:{...run,status:'RUNNING'}}),/active run/);
});
