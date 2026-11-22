import { Worker } from 'bullmq';
import { redisConnection } from '../config/redis';
import { PR_CHAT_QUEUE_NAME } from '../utils/constants';
import { GitHubAppService } from '../services/github-app.service';
import { AiProviderFactory } from '../services/ai/ai-factory';
import { EncryptionService } from '../services/encryption.service';
import { ConfigService } from '../services/config.service';
import type { GitHubService } from '../services/github.service';
import { redisChatStore } from '../services/pr-chat/store';
import { processPrChatJob, type ResponderDeps } from '../services/pr-chat/responder';
import type { PrChatJobData } from '../services/pr-chat/intake';

export const prChatDeps = (): ResponderDeps => ({
  store: redisChatStore(redisConnection as never),
  github: installationId => GitHubAppService.getInstallationService(installationId),
  model: (provider, apiKey) => AiProviderFactory.getProvider(provider, apiKey),
  decryptKey: (vault, ownerUserId) => EncryptionService.decryptVaultKey(vault, ownerUserId),
  loadConfig: (github, owner, repo, ref) => ConfigService.fetchRepoConfig(github as GitHubService, owner, repo, ref),
});

/** Separate from the review worker so a burst of questions never delays reviews. */
export const prChatWorker = new Worker(
  PR_CHAT_QUEUE_NAME,
  async job => {
    const outcome = await processPrChatJob(job.data as PrChatJobData, prChatDeps());
    // Identifiers and fixed reason codes only; never comment text or answers.
    console.log('PR chat job finished', { jobId: job.id, status: outcome.status, ...('reason' in outcome ? { reason: outcome.reason } : {}) });
    return outcome;
  },
  { connection: redisConnection, concurrency: 2 },
);

prChatWorker.on('failed', job => { console.warn('PR chat job failed without a reply', { jobId: job?.id }); });
prChatWorker.on('error', () => { console.warn('PR chat queue worker error'); });
