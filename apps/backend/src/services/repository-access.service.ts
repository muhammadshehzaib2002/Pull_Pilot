import prisma from '../config/prisma';
import { RepositoryContextCache } from './repository-context-cache.service';

/** Revoke only this customer's connection, never another tenant's installation. */
export async function revokeRepositoryAccess(repositoryId: string, userId: string) {
  const changed = await prisma.repository.updateMany({
    where: { id: repositoryId, userId }, data: { isActive: false },
  });
  if (!changed.count) return;
  const { cancelDisconnectedReviews } = await import('../workers/review-recovery');
  await cancelDisconnectedReviews(repositoryId);
  await new RepositoryContextCache().clearRepository(repositoryId);
}
