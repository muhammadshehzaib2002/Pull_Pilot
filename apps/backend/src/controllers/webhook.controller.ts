import { Request, Response } from 'express';
import { analysisQueue } from '../config/queue';
import prisma from '../config/prisma';
import { QuotaService, type QuotaCheckResult } from '../services/quota.service';
import { GitHubAppService } from '../services/github-app.service';
import { RepositoryContextCache } from '../services/repository-context-cache.service';
import { createCommitReview } from '../services/commit-review.service';
import { schedulePrFeedbackFromWebhook, schedulePrFeedbackForCommentEvent } from '../services/pr-feedback/scheduler';

export class WebhookController {
  static async handleGitHubEvent(req: Request, res: Response) {
    const githubEventHeader = req.headers['x-github-event'] as string;
    const payload = req.body;

    console.log(`📡 Received Webhook Event: ${githubEventHeader} (Action: ${payload?.action || 'none'})`);

    // 1. Handle 'ping' events used by GitHub to test delivery
    if (githubEventHeader === 'ping') {
      return res.status(200).json({ message: 'pong' });
    }

    // 2. Handle GitHub App Installation events
    if (githubEventHeader === 'installation') {
      return await WebhookController.handleInstallationEvent(payload, res);
    }

    // 3. Handle GitHub App Installation Repositories (added/removed) events
    if (githubEventHeader === 'installation_repositories') {
      return await WebhookController.handleInstallationRepositoriesEvent(payload, res);
    }

    // PR chat: comments that ask Pull Pilot something. Filtered and queued only.
    if (githubEventHeader === 'issue_comment' || githubEventHeader === 'pull_request_review_comment') {
      // A plain reply under a Pull Pilot comment is also PR feedback; scheduling never blocks chat.
      if (githubEventHeader === 'pull_request_review_comment') await schedulePrFeedbackForCommentEvent(githubEventHeader, payload);
      const { handlePrChatWebhook } = await import('../services/pr-chat/intake');
      return await handlePrChatWebhook(githubEventHeader, payload, res);
    }

    // Ref lifecycle events have no pair of branch commits to review. Ignore
    // them before repository registration, job creation, or quota reservation.
    if (githubEventHeader === 'push') {
      const reason = payload?.created ? 'branch-created'
        : payload?.deleted ? 'branch-deleted'
        : typeof payload?.ref === 'string' && payload.ref.startsWith('refs/tags/') ? 'tag-push'
        : null;
      if (reason) return res.status(200).json({ status: 'SKIPPED', reason });
    }

    // 4. Handle PR review events (pull_request, etc.)
    //    Billing moved to Polar and arrives on /api/billing/webhook.
    try {
      const repoFullName = payload?.repository?.full_name;
      const githubRepoId = payload?.repository?.id;
      if (!repoFullName || !githubRepoId) {
        return res.status(400).json({ error: 'Invalid repository structure in payload' });
      }

      const githubInstallationId = payload.installation?.id ? BigInt(payload.installation.id) : null;

      // GitHub IDs are stable; names can change and are not a tenant boundary.
      const matchingRepos = await prisma.repository.findMany({
        where: {
          githubRepoId: BigInt(githubRepoId),
          isActive: true,
          ...(githubInstallationId
            ? { installation: { githubInstallationId } }
            : { installationId: null }),
        },
        include: { installation: true },
        take: 2,
      });
      if (matchingRepos.length > 1) {
        console.error(`Ambiguous repository ownership for GitHub repository ${githubRepoId}; refusing cross-tenant routing.`);
        return res.status(200).json({ status: 'SKIPPED', reason: 'ambiguous-repository-ownership' });
      }
      let dbRepo: (typeof matchingRepos)[number] | null = matchingRepos[0] ?? null;

      // If repository not found directly, check if installation exists to link/activate it
      if (!dbRepo && githubInstallationId && prisma.installation?.findUnique) {
        const dbInstallation = await prisma.installation.findUnique({
          where: { githubInstallationId },
        });

        if (dbInstallation && dbInstallation.userId) {
          try {
            dbRepo = await prisma.repository.create({
              data: {
                userId: dbInstallation.userId,
                installationId: dbInstallation.id,
                githubRepoId: BigInt(githubRepoId),
                fullName: repoFullName,
                isPrivate: Boolean(payload.repository?.private),
                isActive: true,
              },
              include: { installation: true },
            });
            console.log(`✨ Automatically registered repository ${repoFullName} for installation ${githubInstallationId}`);
          } catch (createErr) {
            if ((createErr as { code?: string })?.code !== 'P2002') throw createErr;
            // Another webhook may have registered this connection after our
            // initial lookup. Recover its row and continue this commit's review.
            const existing = await prisma.repository.findUnique({
              where: { installationId_githubRepoId: {
                installationId: dbInstallation.id, githubRepoId: BigInt(githubRepoId),
              } },
              include: { installation: true },
            });
            if (!existing) throw createErr;
            if (existing.userId !== dbInstallation.userId || existing.installation?.userId !== dbInstallation.userId) {
              return res.status(200).json({ status: 'SKIPPED', reason: 'repository-ownership-mismatch' });
            }
            dbRepo = existing.isActive ? existing : null;
          }
        }
      }

      if (!dbRepo) {
        console.log(`⚠️ Skipping: Repo ${repoFullName} not active in system database.`);
        return res.status(200).json({ status: 'SKIPPED', reason: 'inactive-repository' });
      }

      // PR feedback learning: schedule one bounded, debounced read of reactions,
      // threads, replies and later commits. Never throws or blocks the review.
      const feedbackScheduled = await schedulePrFeedbackFromWebhook(githubEventHeader, payload, dbRepo);
      if (githubEventHeader === 'pull_request_review_thread') {
        return res.status(200).json({ status: feedbackScheduled ? 'FEEDBACK_SCHEDULED' : 'SKIPPED', reason: 'review-thread' });
      }

      let jobType: 'PULL_REQUEST' | 'PUSH' | null = null;
      let refId: string = '';

      // 5. Parse event types and filter allowed actions
      if (githubEventHeader === 'pull_request') {
        const allowedActions = ['opened', 'synchronize', 'reopened'];
        if (!allowedActions.includes(payload.action)) {
          return res.status(200).json({ status: 'SKIPPED', reason: `action-${payload.action}-ignored` });
        }
        jobType = 'PULL_REQUEST';
        refId = payload.pull_request?.number ? payload.pull_request.number.toString() : '';
      } else if (githubEventHeader === 'push') {
        jobType = 'PUSH';
        refId = payload.after || '';
      }

      if (!jobType) {
        return res.status(200).json({ status: 'SKIPPED', reason: 'unsupported-event-type' });
      }

      // A repository/commit identifies an automatic review, across event types.
      // Refuse SHA-less deliveries before claiming a review or spending quota.
      const commitSha =
        jobType === 'PULL_REQUEST'
          ? payload.pull_request?.head?.sha ?? null
          : payload.after ?? null;

      if (!commitSha) {
        console.warn(
          `⚠️ Skipping review for ${repoFullName} ${jobType} ${refId}: payload carried no head commit SHA.`,
        );
        await prisma.analysisJob.create({
          data: {
            repositoryId: dbRepo.id,
            eventType: jobType,
            referenceId: refId,
            status: 'SKIPPED',
            results: {
              reason: 'missing-head-sha',
              details: 'Webhook payload did not include a resolvable head commit SHA, so the review could not be identified or anchored to a diff.',
            },
          },
        });
        return res.status(200).json({ status: 'SKIPPED', reason: 'missing-head-sha' });
      }

      let baseSha = jobType === 'PULL_REQUEST' ? payload.pull_request?.base?.sha : payload.before;
      if (jobType === 'PUSH' && payload.ref?.startsWith('refs/heads/')) {
        // A push can arrive before its PR synchronize webhook. Resolve it to a
        // PR now so the single review still uses the PR diff and posts comments.
        // Lookup failures fail the delivery before any quota is reserved.
        const [owner, repoName] = repoFullName.split('/');
        const github = await GitHubAppService.getInstallationService(payload.installation?.id);
        const pull = await github.findOpenPullRequestForHead(
          owner, repoName, payload.ref.slice('refs/heads/'.length), commitSha, githubRepoId,
        );
        if (pull) {
          jobType = 'PULL_REQUEST';
          refId = String(pull.number);
          baseSha = pull.base.sha;
        }
      }

      const isPrivate = Boolean(payload.repository?.private);
      const reviewRepository = dbRepo;

      const enqueueReview = (jobId: string) => analysisQueue.add(`analyze-${jobType}-${refId}`, {
        jobId,
        repositoryId: reviewRepository.id,
        userId: reviewRepository.userId,
        fullName: repoFullName,
        eventType: jobType,
        referenceId: refId,
        githubInstallationId: payload.installation?.id ? String(payload.installation.id) : null,
        installationId: reviewRepository.installationId,
        isPrivate,
        payloadSnapshot: { headSha: commitSha, baseSha },
      }, { jobId });

      const retryPendingReview = async (job: {
        id: string; status: string; eventType: string; referenceId: string;
        quotaLedgerId: string | null; quotaRefundedAt: Date | null;
      }) => {
        // A claim can precede its quota reservation. Only restore reserved work
        // that has never started; do not replay active or terminal reviews.
        // Cross-event duplicates must not replace the original review's range.
        if (job.status !== 'QUEUED' || !job.quotaLedgerId || job.quotaRefundedAt ||
            job.eventType !== jobType || job.referenceId !== refId) return;
        if (!await analysisQueue.getJob(job.id)) {
          // Fence off an old recovery snapshot before restoring the queue job.
          // A review that advanced or was cancelled meanwhile stays untouched.
          const pending = await prisma.analysisJob.updateMany({
            where: { id: job.id, status: 'QUEUED', quotaLedgerId: job.quotaLedgerId, quotaRefundedAt: null },
            data: { updatedAt: new Date() },
          });
          if (!pending.count) return;
          // The same stable ID makes concurrent retries safe in BullMQ. Let a
          // Redis error reach the 500 handler so another redelivery can retry.
          await enqueueReview(job.id);
        }
      };

      // Keep repository private flag updated if changed
      if (prisma.repository.update && typeof dbRepo.isPrivate === 'boolean' && dbRepo.isPrivate !== isPrivate) {
        try {
          await prisma.repository.update({
            where: { id: dbRepo.id },
            data: { isPrivate },
          });
        } catch {
          // ignore error if update not mocked/supported
        }
      }

      // 6. Atomically claim before any quota or comment side effects.
      let newJob;
      try {
        const claim = await createCommitReview({
          repositoryId: dbRepo.id, eventType: jobType, referenceId: refId, commitSha,
        });
        if (!claim.created) {
          await retryPendingReview(claim.job);
          return res.status(200).json({ status: 'DUPLICATE', jobId: claim.job.id });
        }
        newJob = claim.job;
      } catch (createErr) {
        // Retain compatibility with the legacy event/ref/SHA unique index.
        const isDuplicate =
          (createErr as { code?: string })?.code === 'P2002' ||
          /unique|already exists/i.test((createErr as Error)?.message ?? '');
        if (isDuplicate) {
          const existing = await prisma.analysisJob.findFirst({
            where: { repositoryId: dbRepo.id, commitSha },
          });
          if (existing) {
            await retryPendingReview(existing);
            return res.status(200).json({ status: 'DUPLICATE', jobId: existing.id });
          }
          return res.status(200).json({
            status: 'DUPLICATE', message: 'This commit has already been queued for review.',
          });
        }
        throw createErr;
      }

      const skipForQuota = async (quota: QuotaCheckResult) => {
        // Save the retryable reason before any GitHub request can fail.
        await prisma.analysisJob.update({
          where: { id: newJob.id },
          data: { status: 'SKIPPED', results: { reason: 'quota-exceeded', details: quota.reason } },
        });
        return res.status(200).json({ status: 'SKIPPED', reason: 'quota-exceeded', usage: quota.usage });
      };

      // 7. Verify the usage owner, including for legacy quota-blocked reviews.
      const quotaCheck = await QuotaService.checkQuota(dbRepo.installationId, isPrivate, dbRepo.userId);
      if (!quotaCheck.allowed) return await skipForQuota(quotaCheck);

      // Record usage once for the claimed job. Reviews have no plan-based cap.
      const reservation = await QuotaService.reserveReview(dbRepo.installationId, isPrivate, dbRepo.userId, newJob.id);
      if (!reservation.allowed) return await skipForQuota(reservation);

      // 8. Enqueue job into BullMQ
      await enqueueReview(newJob.id);

      console.log(`✅ Job queued successfully. ID: ${newJob.id}`);
      return res.status(202).json({
        status: 'QUEUED',
        jobId: newJob.id,
        message: 'Analysis task distributed to processing fleet.',
      });
    } catch (err) {
      console.error('💥 Error processing webhook payload:', err);
      return res.status(500).json({ error: 'Internal processing error' });
    }
  }

  /**
   * Handles GitHub App installation lifecycle events.
   */
  private static async handleInstallationEvent(payload: any, res: Response) {
    const action = payload.action;
    const installation = payload.installation;

    if (!installation) {
      return res.status(400).json({ error: 'Missing installation payload' });
    }

    const githubInstallationId = BigInt(installation.id);
    const accountLogin = installation.account?.login || 'unknown';
    const accountType = installation.account?.type || 'User';
    const avatarUrl = installation.account?.avatar_url || null;

    if (action === 'created' && prisma.installation?.upsert) {
      await prisma.installation.upsert({
        where: { githubInstallationId },
        update: {
          accountLogin,
          accountType,
          avatarUrl,
          ...(payload.sender?.id ? { createdByGithubId: String(payload.sender.id) } : {}),
        },
        create: {
          githubInstallationId,
          accountLogin,
          accountType,
          avatarUrl,
          createdByGithubId: payload.sender?.id ? String(payload.sender.id) : null,
          plan: 'FREE',
        },
      });
      console.log(`🎉 New GitHub App installation registered: ${accountLogin} (ID: ${installation.id})`);
    } else if (action === 'deleted' && prisma.installation?.deleteMany) {
      // The installation -> repository relation is onDelete: SetNull, so deleting
      // the installation neither removes repositories nor their cached code.
      // Clear the cached context first, while the link still exists.
      if (prisma.repository?.findMany) {
        const repos = await prisma.repository.findMany({
          where: { installation: { githubInstallationId } },
          select: { id: true },
        });
        const cache = new RepositoryContextCache();
        await prisma.repository.updateMany({ where: { installation: { githubInstallationId } }, data: { isActive: false } });
        const { cancelDisconnectedReviews } = await import('../workers/review-recovery');
        for (const repo of repos) {
          await cancelDisconnectedReviews(repo.id);
          await cache.clearRepository(repo.id);
        }
      }
      await prisma.installation.deleteMany({
        where: { githubInstallationId },
      });
      console.log(`🗑️ GitHub App installation deleted: ${accountLogin} (ID: ${installation.id})`);
    }

    return res.status(200).json({ status: 'PROCESSED', action });
  }

  /**
   * Handles adding and removing repositories from a GitHub App installation.
   */
  private static async handleInstallationRepositoriesEvent(payload: any, res: Response) {
    const action = payload.action;
    const githubInstallationId = BigInt(payload.installation.id);

    if (!prisma.installation?.findUnique) {
      return res.status(200).json({ status: 'PROCESSED', action });
    }

    const dbInstallation = await prisma.installation.findUnique({
      where: { githubInstallationId },
    });

    if (!dbInstallation) {
      return res.status(200).json({ status: 'SKIPPED', reason: 'installation-not-found' });
    }

    if (action === 'added' && Array.isArray(payload.repositories_added)) {
      for (const repo of payload.repositories_added) {
        if (dbInstallation.userId) {
          const repoId = BigInt(repo.id);
          const existingRepo = await prisma.repository.findFirst({ where: { githubRepoId: repoId } });
          if (existingRepo && existingRepo.userId === dbInstallation.userId &&
              (!existingRepo.installationId || existingRepo.installationId === dbInstallation.id)) {
            await prisma.repository.update({
              where: { id: existingRepo.id },
              data: {
                userId: dbInstallation.userId,
                fullName: repo.full_name,
                isPrivate: Boolean(repo.private),
                isActive: true,
                installationId: dbInstallation.id,
                defaultBranch: repo.default_branch ?? null,
              },
            });
          } else if (existingRepo?.installationId === dbInstallation.id) {
            console.error(`Repository ${repo.full_name} is linked to installation ${dbInstallation.id} under another user; skipping ownership change.`);
          } else {
            await prisma.repository.create({
              data: {
                userId: dbInstallation.userId,
                installationId: dbInstallation.id,
                githubRepoId: repoId,
                fullName: repo.full_name,
                isPrivate: Boolean(repo.private),
                isActive: true,
                defaultBranch: repo.default_branch ?? null,
              },
            });
          }
        }
      }
    } else if (action === 'removed' && Array.isArray(payload.repositories_removed)) {
      const cache = new RepositoryContextCache();
      for (const repo of payload.repositories_removed) {
        if (prisma.repository?.updateMany) {
          // Removing a repository deletes the code we copied from it. Retention
          // is indefinite, so deactivation alone would keep those rows forever.
          const affected = await prisma.repository.findMany({
            where: { githubRepoId: BigInt(repo.id), installationId: dbInstallation.id },
            select: { id: true },
          });
          await prisma.repository.updateMany({
            where: { githubRepoId: BigInt(repo.id), installationId: dbInstallation.id },
            data: { isActive: false },
          });
          const { cancelDisconnectedReviews } = await import('../workers/review-recovery');
          for (const row of affected) {
            await cancelDisconnectedReviews(row.id);
            await cache.clearRepository(row.id);
          }
        }
      }
    }

    return res.status(200).json({ status: 'PROCESSED', action });
  }
}

