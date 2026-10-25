'use strict';
const fs=require('node:fs'),path=require('node:path');
const {read,sha,writeJson,cliArgs}=require('../pr-scale/common.cjs');
const {summary,CODEX}=require('./codex.cjs');
const {validateLock}=require('../pr-scale/freeze.cjs');
function buildReport({dataset,manifest,lock,run},agent=CODEX){
 validateLock(lock);
 if(sha(run.cohort)!==run.cohortHash||run.cohort.authentication!==agent.authentication||run.cohort.apiKeyFallback!==false||run.cohort.workflow!==agent.workflow)throw Error('Invalid subscription plan cohort');
 if(run.status==='RUNNING')throw Error('Wait for the active run to finish before publishing');
 if(run.cohort.datasetSha256!==lock.datasetSha256||sha(dataset.upstream)!==sha(lock.upstream)||run.planned.some(p=>!lock.cases.some(c=>c.id===p.caseId&&c.snapshotSha256===p.snapshotSha256)))throw Error('Report input identity changed');
 const value=summary(dataset,manifest,run,agent),unconfirmedSessions=run.sessionsStarted-value.meteredSessions;
 const {inputTokens,outputTokens,remainingPlanAllowance,...fields}=value;
 return {...fields,status:run.stopReason||run.results.some(r=>['ERROR','UNCONFIRMED','STARTED','PARTIAL'].includes(r.status))?'PARTIAL':run.status,executionStatus:run.status,
  upstream:dataset.upstream,runArtifactSha256:sha(run),inputDatasetSha256:lock.datasetSha256,
  continuationOf:run.cohort.continuationOf??null,unconfirmedSessions,reportedInputTokens:inputTokens,reportedOutputTokens:outputTokens,
  totalInputTokens:unconfirmedSessions?null:inputTokens,totalOutputTokens:unconfirmedSessions?null:outputTokens,
  quotaDetailsPublished:false,
  skippedPRs:run.results.filter(r=>r.status==='SKIPPED').length,failedPRs:run.results.filter(r=>r.groups.length&&(r.status==='ERROR'||r.status==='UNCONFIRMED')).length,
  pendingPreparedPRs:value.coverage.filter(c=>c.inputStatus==='FROZEN'&&c.status==='PENDING').length,
  candidates:run.results.flatMap(r=>r.findings.map(f=>({caseId:r.caseId,reviewStatus:r.status,...f,verification:'UNADJUDICATED'})))};
}
function markdown(value){return `# Codex plan benchmark: delegated fixed-context review\n\nAuthentication: **Codex plan / ChatGPT sign-in**. API-key fallback is disabled. Model: **${value.model}**.\n\nThe pinned AACR evaluation input contains **${value.availablePRs} PRs**; source was prepared for **${value.preparedPRs}**. This cohort planned **${value.plannedPRs}**.\n\n| Coverage | PRs |\n| --- | ---: |\n| Completed reviews | ${value.completedPRs} |\n| Failed reviews | ${value.failedPRs} |\n| Skipped reviews | ${value.skippedPRs} |\n| Prepared PRs still pending | ${value.pendingPreparedPRs} |\n| Source unavailable | ${value.coverage.filter(c=>c.inputStatus!=='FROZEN').length} |\n\nStop reason: **${value.stopReason??'all planned inputs processed'}**. Execution status: ${value.executionStatus}; review status: ${value.status}.\n\nSessions started: **${value.sessionsStarted}**, including inherited sessions. Metered: **${value.meteredSessions}**. Unconfirmed: **${value.unconfirmedSessions}**. Reported usage: **${value.reportedInputTokens} input tokens** and **${value.reportedOutputTokens} output tokens**. Unconfirmed sessions are not assigned zero usage. Token counts are not a dollar invoice or a measure of remaining plan allowance. Personal quota snapshots remain private.\n\n**${value.candidateReports} candidate findings** were recorded; they remain unadjudicated and are not a verified bug count. Precision, recall and F1 remain unavailable.\n\nThis tests bounded prepared context and PullPilot's review rules, grouping and evidence validation. It does not exercise the hosted search/read investigation loop, deterministic scanners, queue or delivery. Results stay separate from hosted API-model cohorts. Continued orchestration cohorts are not a controlled comparison. Completed groups are reused; failed or uncertain model sessions are not automatically replayed.\n\nSee codex-status.v2.json for every PR, file coverage, candidate findings and run/input hashes. Raw prompts, benchmark reference answers, model reasoning, credentials and personal account/quota details are not published.\n`;}
function main(){const opts=cliArgs(process.argv.slice(2),['run','store','out']);if(!opts.run||!opts.out)throw Error('Require --run authoritative-codex-run.json --out report-directory');
 const store=path.resolve(opts.store??'.benchmark-datasets/aacr'),value=buildReport({dataset:read(path.join(store,'dataset.json')),manifest:read(path.join(store,'preparation.json')),lock:read(path.join(store,'lock.json')),run:read(opts.run)});
 fs.mkdirSync(opts.out,{recursive:true});writeJson(path.join(opts.out,'codex-status.v2.json'),value);fs.writeFileSync(path.join(opts.out,'codex-status.v2.md'),markdown(value));
 console.log(JSON.stringify({completedPRs:value.completedPRs,failedPRs:value.failedPRs,pendingPreparedPRs:value.pendingPreparedPRs,sessions:value.sessionsStarted,candidateReports:value.candidateReports,stopReason:value.stopReason}));
}
if(require.main===module)try{main();}catch(error){console.error(error.message);process.exitCode=1;}
module.exports={buildReport,markdown};
