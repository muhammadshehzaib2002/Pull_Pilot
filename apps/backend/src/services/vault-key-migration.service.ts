import prisma from '../config/prisma';
import { EncryptionService, VAULT_KEY_PREFIX } from './encryption.service';

/** Offline only: normal vault reads must never accept the legacy format. */
export async function migrateVaultKeys({ apply = false, batchSize = 100 }: { apply?: boolean; batchSize?: number } = {}) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error('Invalid batch size');
  const stats = { apply, scanned: 0, bound: 0, legacy: 0, migrated: 0, conflicts: 0, failed: 0 };
  let after: string | undefined;
  for (;;) {
    const rows = await prisma.vault.findMany({
      where: after === undefined ? {} : { id: { gt: after } },
      orderBy: { id: 'asc' }, take: batchSize,
      select: { id: true, userId: true, provider: true, encryptedGeminiKey: true, iv: true, authTag: true, salt: true },
    });
    if (!rows.length) return stats;
    for (const row of rows) {
      stats.scanned++;
      try {
        if (row.encryptedGeminiKey.startsWith(VAULT_KEY_PREFIX)) {
          await EncryptionService.decryptVaultKey(row, row.userId);
          stats.bound++;
          continue;
        }
        stats.legacy++;
        const plaintext = await EncryptionService.decrypt(row.encryptedGeminiKey, row.iv, row.authTag, row.salt);
        if (!apply) continue;
        const sealed = await EncryptionService.encryptVaultKey(plaintext, row.userId, row.provider);
        // Match the entire snapshot, including owner/provider, so a save or
        // deletion during this operation cannot be overwritten or resurrected.
        const updated = await prisma.vault.updateMany({ where: row, data: {
          encryptedGeminiKey: sealed.encryptedData, iv: sealed.iv, authTag: sealed.authTag, salt: sealed.salt,
        } });
        if (updated.count === 1) stats.migrated++; else stats.conflicts++;
      } catch {
        stats.failed++;
      }
    }
    after = rows[rows.length - 1]!.id;
  }
}
