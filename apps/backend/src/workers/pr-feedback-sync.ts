import { GitHubAppService } from '../services/github-app.service';
import { githubFeedbackSource } from '../services/pr-feedback/github-source';
import { purgeExpiredPrFeedback, runDuePrFeedbackSyncs, SCHEDULE } from '../services/pr-feedback/scheduler';
import { syncPullRequestFeedback } from '../services/pr-feedback/sync.service';

/** One tick: a bounded batch of due PR feedback syncs, then the retention sweep. */
export async function prFeedbackTick() {
  await runDuePrFeedbackSyncs(async repository => githubFeedbackSource(
    await GitHubAppService.getInstallationOctokit(repository.installation?.githubInstallationId.toString())),
  syncPullRequestFeedback);
  await purgeExpiredPrFeedback();
}

export function startPrFeedbackSync() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await prFeedbackTick(); }
    catch { console.warn('[PR feedback] Feedback sync unavailable; will retry'); }
    finally { running = false; }
  };
  setInterval(tick, SCHEDULE.tickMs).unref();
}
