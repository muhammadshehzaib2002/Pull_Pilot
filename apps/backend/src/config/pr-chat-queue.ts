import { Queue } from 'bullmq';
import { redisConnection } from './redis';
import { FAILED_JOB_RETENTION_SECONDS, PR_CHAT_QUEUE_NAME } from '../utils/constants';

/**
 * One attempt only: an answer that failed after a model call or a post is never
 * replayed, so a comment cannot receive two replies or two charges.
 */
export const prChatQueue = new Queue(PR_CHAT_QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
    removeOnFail: { age: FAILED_JOB_RETENTION_SECONDS },
  },
});
