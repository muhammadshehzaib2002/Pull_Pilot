import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EncryptionService, type EncryptedVaultKey } from './encryption.service';

const { findMany, updateMany } = vi.hoisted(() => ({ findMany: vi.fn(), updateMany: vi.fn() }));
vi.mock('../config/prisma', () => ({ default: { vault: { findMany, updateMany } } }));
import { migrateVaultKeys } from './vault-key-migration.service';

type Row = EncryptedVaultKey & { id: string; userId: string };
let rows: Row[];
const originalKey = process.env.ENCRYPTION_KEY;
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  process.env.ENCRYPTION_KEY = 'test-secret-key-used-only-for-vitest!!!';
  rows = [];
  findMany.mockImplementation(async ({ where, take }) => rows.filter(row => !where.id || row.id > where.id.gt)
    .sort((a, b) => a.id.localeCompare(b.id)).slice(0, take).map(row => ({ ...row })));
  updateMany.mockImplementation(async ({ where, data }) => {
    const row = rows.find(row => row.id === where.id);
    if (!row || Object.entries(where).some(([key, value]) => row[key as keyof Row] !== value)) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  });
});
afterEach(() => { process.env.ENCRYPTION_KEY = originalKey; vi.restoreAllMocks(); });

async function add(id: string, bound = false) {
  const userId = `owner-${id}`, provider = 'CLAUDE';
  const envelope = bound ? await EncryptionService.encryptVaultKey(`secret-${id}`, userId, provider)
    : await EncryptionService.encrypt(`secret-${id}`);
  const row = { id, userId, provider, encryptedGeminiKey: envelope.encryptedData,
    iv: envelope.iv, authTag: envelope.authTag, salt: envelope.salt };
  rows.push(row);
  return row;
}

describe('offline vault key migration', () => {
  it('defaults to dry run, validates both formats and reads bounded pages without writes', async () => {
    await add('1'); await add('2', true); await add('3');
    const before = structuredClone(rows);
    expect(await migrateVaultKeys({ batchSize: 1 })).toEqual({ apply: false, scanned: 3, bound: 1, legacy: 2, migrated: 0, conflicts: 0, failed: 0 });
    expect(findMany).toHaveBeenCalledTimes(4);
    expect(updateMany).not.toHaveBeenCalled();
    expect(rows).toEqual(before);
  });
  it('rewraps legacy keys, preserves owner/provider and reruns without rewriting bound keys', async () => {
    const first = await add('1'); await add('2'); const existing = { ...await add('3', true) };
    const before = { ...first };
    const result = await migrateVaultKeys({ apply: true, batchSize: 2 });
    expect(result).toMatchObject({ scanned: 3, bound: 1, legacy: 2, migrated: 2, failed: 0, conflicts: 0 });
    expect(updateMany).toHaveBeenCalledWith({ where: before, data: expect.objectContaining({ encryptedGeminiKey: expect.stringMatching(/^v2:/) }) });
    for (const row of rows) expect(await EncryptionService.decryptVaultKey(row, row.userId)).toBe(`secret-${row.id}`);
    expect(rows[2]).toEqual(existing);
    updateMany.mockClear();
    expect(await migrateVaultKeys({ apply: true })).toMatchObject({ scanned: 3, bound: 3, legacy: 0, migrated: 0, failed: 0 });
    expect(updateMany).not.toHaveBeenCalled();
  });
  it.each(['save', 'delete'])('does not overwrite a concurrent %s and counts the conflict', async action => {
    await add('1');
    updateMany.mockImplementationOnce(async () => {
      if (action === 'delete') rows = []; else rows[0].encryptedGeminiKey = 'concurrent-save';
      return { count: 0 };
    });
    expect(await migrateVaultKeys({ apply: true })).toMatchObject({ migrated: 0, conflicts: 1, failed: 0 });
    expect(rows.map(row => row.encryptedGeminiKey)).toEqual(action === 'delete' ? [] : ['concurrent-save']);
  });
  it('leaves invalid envelopes unchanged, counts failures, and continues other rows', async () => {
    const truncated = await add('1'); truncated.authTag = truncated.authTag.slice(0, 8);
    const swapped = await add('2', true); swapped.userId = 'another-owner';
    await add('3');
    const badRows = structuredClone(rows.slice(0, 2));
    const result = await migrateVaultKeys({ apply: true });
    expect(result).toMatchObject({ scanned: 3, migrated: 1, failed: 2 });
    expect(rows.slice(0, 2)).toEqual(badRows);
    expect(JSON.stringify(result)).not.toContain('secret-');
    expect(await EncryptionService.decryptVaultKey(rows[2], 'owner-3')).toBe('secret-3');
  });
  it('never rewrites records when the configured master key is wrong', async () => {
    await add('1'); await add('2', true);
    process.env.ENCRYPTION_KEY = 'a-different-test-master-key!!!';
    expect(await migrateVaultKeys({ apply: true })).toMatchObject({ failed: 2, migrated: 0 });
    expect(updateMany).not.toHaveBeenCalled();
  });
  it.each([0, -1, 101, 1.5, NaN])('rejects an invalid batch size: %s', async batchSize => {
    await expect(migrateVaultKeys({ batchSize })).rejects.toThrow('Invalid batch size');
    expect(findMany).not.toHaveBeenCalled();
  });
});
