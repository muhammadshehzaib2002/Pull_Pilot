import prisma from '../config/prisma';
import type { GitHubService } from './github.service';

/** Claim before posting: concurrent commits must not produce duplicate comments. */
export async function postQuotaNoticeOnce(
  key: { githubRepoId: bigint; pullNumber: number; billingMonth: string },
  github: Pick<GitHubService, 'createIssueComment'>,
  owner: string, repo: string, body: string,
) {
  try {
    await prisma.quotaNotice.create({ data: key });
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2002') return;
    throw error;
  }

  const result = await github.createIssueComment(owner, repo, key.pullNumber, body);
  // A definite rejection is safe to retry on a later delivery. Keep the claim
  // on unknown outcomes (including thrown transport errors): GitHub may have
  // accepted the comment even if its response never reached us.
  if (!result.ok && (result.failure === 'REJECTED' || result.failure === 'RETRYABLE')) {
    await prisma.quotaNotice.delete({ where: { githubRepoId_pullNumber_billingMonth: key } });
  }
}
