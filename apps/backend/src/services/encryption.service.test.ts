import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCipheriv, scryptSync } from 'node:crypto';
import { EncryptionService, VAULT_KEY_PREFIX } from './encryption.service';

const originalKey = process.env.ENCRYPTION_KEY;
beforeEach(() => { process.env.ENCRYPTION_KEY = 'test-secret-key-used-only-for-vitest!!!'; vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { process.env.ENCRYPTION_KEY = originalKey; vi.restoreAllMocks(); });

describe('asynchronous encryption', () => {
  it.each(['', 'my-api-key', 'مرحبا 🌍 héllo', JSON.stringify({ token: 'private' }), 'A'.repeat(1024 * 1024)])('round-trips payload %#', async text => {
    const value = await EncryptionService.encrypt(text);
    expect(value.iv).toMatch(/^[0-9a-f]{32}$/);
    expect(value.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(value.authTag).toMatch(/^[0-9a-f]{32}$/);
    expect(await EncryptionService.decrypt(value.encryptedData, value.iv, value.authTag, value.salt)).toBe(text);
  });
  it('keeps independent random IVs/salts and hides plaintext', async () => {
    const [a, b] = await Promise.all([EncryptionService.encrypt('private-key'), EncryptionService.encrypt('private-key')]);
    expect(a.iv).not.toBe(b.iv); expect(a.salt).not.toBe(b.salt); expect(a.encryptedData).not.toBe(b.encryptedData);
    expect(JSON.stringify(a)).not.toContain('private-key');
  });
  it.each(['encryptedData', 'iv', 'authTag', 'salt'] as const)('rejects tampered %s', async field => {
    const value = await EncryptionService.encrypt('private-key');
    value[field] = (value[field][0] === '0' ? '1' : '0') + value[field].slice(1);
    await expect(EncryptionService.decrypt(value.encryptedData, value.iv, value.authTag, value.salt)).rejects.toThrow('Decryption failure');
  });
  it('reads records produced by the old synchronous implementation', async () => {
    const salt = Buffer.alloc(16, 3), iv = Buffer.alloc(16, 7);
    const key = scryptSync(process.env.ENCRYPTION_KEY!, salt, 32);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update('legacy-saved-key', 'utf8'), cipher.final()]).toString('hex');
    expect(await EncryptionService.decrypt(ciphertext, iv.toString('hex'), cipher.getAuthTag().toString('hex'), salt.toString('hex'))).toBe('legacy-saved-key');
  });
  it('rejects every truncated tag length and an oversized tag even with a matching prefix', async () => {
    const value = await EncryptionService.encrypt('private-key');
    for (const bytes of Array.from({ length: 16 }, (_, index) => index)) {
      await expect(EncryptionService.decrypt(value.encryptedData, value.iv, value.authTag.slice(0, bytes * 2), value.salt))
        .rejects.toThrow('Decryption failure');
    }
    await expect(EncryptionService.decrypt(value.encryptedData, value.iv, value.authTag + '00', value.salt))
      .rejects.toThrow('Decryption failure');
  });
  it.each(['encryptedData', 'iv', 'authTag', 'salt'] as const)('rejects silently truncated hex encodings in %s', async field => {
    const original = await EncryptionService.encrypt('private-key');
    for (const suffix of ['z', '00zz', '0', '\n', '0\n', '0\r']) {
      const value = { ...original, [field]: original[field] + suffix };
      await expect(EncryptionService.decrypt(value.encryptedData, value.iv, value.authTag, value.salt))
        .rejects.toThrow('Decryption failure');
    }
  });
  it.each(['iv', 'salt'] as const)('rejects incorrect decoded %s lengths', async field => {
    const original = await EncryptionService.encrypt('private-key');
    for (const replacement of ['', original[field].slice(2), original[field] + '00']) {
      const value = { ...original, [field]: replacement };
      await expect(EncryptionService.decrypt(value.encryptedData, value.iv, value.authTag, value.salt))
        .rejects.toThrow('Decryption failure');
    }
  });
  it('requires the exact AAD when provided and still supports ordinary artifacts', async () => {
    const aad = Buffer.from('artifact-context');
    const value = await EncryptionService.encrypt('private', aad);
    expect(await EncryptionService.decrypt(value.encryptedData, value.iv, value.authTag, value.salt, aad)).toBe('private');
    for (const wrong of [undefined, Buffer.from('other-context')]) {
      await expect(EncryptionService.decrypt(value.encryptedData, value.iv, value.authTag, value.salt, wrong))
        .rejects.toThrow('Decryption failure');
    }
  });
  it('rejects missing configuration and malformed ciphertext without raw crypto details', async () => {
    delete process.env.ENCRYPTION_KEY;
    await expect(EncryptionService.encrypt('private')).rejects.toThrow('ENCRYPTION_KEY');
    process.env.ENCRYPTION_KEY = 'test-secret-key-used-only-for-vitest!!!';
    await expect(EncryptionService.decrypt('zzzz', 'zzzz', 'zzzz', 'zzzz')).rejects.toThrow('Decryption failure - key may be compromised or invalid.');
  });
  it('allows event-loop work while a batch of derivations is pending', async () => {
    let settled = false;
    const pending = Promise.all(Array.from({ length: 16 }, () => EncryptionService.encrypt('key'))).then(() => { settled = true; });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(settled).toBe(false);
    await pending;
  });
  it('bounds the derivation backlog instead of admitting unbounded expensive work', async () => {
    const results = await Promise.allSettled(Array.from({ length: 80 }, () => EncryptionService.encrypt('key')));
    expect(results.some(result => result.status === 'rejected')).toBe(true);
    expect(results.some(result => result.status === 'fulfilled')).toBe(true);
    // Capacity is released even after rejection.
    await expect(EncryptionService.encrypt('next')).resolves.toHaveProperty('encryptedData');
  }, 15000);
});

describe('owner-bound vault keys', () => {
  const asRow = (value: Awaited<ReturnType<typeof EncryptionService.encrypt>>, provider = 'CLAUDE') => ({
    ...value, encryptedGeminiKey: value.encryptedData, provider,
  });
  it('authenticates an empty local Ollama credential against its owner/provider', async () => {
    const value = await EncryptionService.encryptVaultKey('', 'owner', 'OLLAMA');
    expect(await EncryptionService.decryptVaultKey(asRow(value, 'OLLAMA'), 'owner')).toBe('');
    await expect(EncryptionService.decryptVaultKey(asRow(value, 'DEEPSEEK'), 'owner')).rejects.toThrow('Decryption failure');
  });

  it.each(['GEMINI', 'OPENAI', 'CLAUDE', 'GROK', 'GROQ', 'DEEPSEEK', 'OLLAMA'])('round-trips keys for their owner and %s provider', async provider => {
    const value = await EncryptionService.encryptVaultKey('private-key سلام', 'owner-a', provider);
    expect(value.encryptedData.startsWith(VAULT_KEY_PREFIX)).toBe(true);
    expect(await EncryptionService.decryptVaultKey(asRow(value, provider), 'owner-a')).toBe('private-key سلام');
  });
  it('rejects whole-envelope swaps across users, even when the row claims the expected owner', async () => {
    const value = await EncryptionService.encryptVaultKey('owner-a-key', 'owner-a', 'CLAUDE');
    const swapped = { ...asRow(value), userId: 'owner-b' };
    await expect(EncryptionService.decryptVaultKey(swapped, 'owner-b')).rejects.toThrow('Decryption failure');
    expect(await EncryptionService.decryptVaultKey(swapped, 'owner-a')).toBe('owner-a-key');
  });
  it('authenticates the provider and prevents ambiguous owner/provider contexts', async () => {
    const value = await EncryptionService.encryptVaultKey('private-key', 'owner:a', 'CLAUDE');
    await expect(EncryptionService.decryptVaultKey(asRow(value, 'OPENAI'), 'owner:a')).rejects.toThrow('Decryption failure');
    await expect(EncryptionService.decryptVaultKey(asRow(value, 'a:CLAUDE'), 'owner')).rejects.toThrow('Decryption failure');
  });
  it('rejects ambiguous pre-upgrade Grok records until re-saved and keeps Groq binding distinct', async () => {
    const value = await EncryptionService.encryptVaultKey('private-key', 'owner', 'GROK');
    await expect(EncryptionService.decryptVaultKey({ ...asRow(value, 'GROK'), needsProviderConfirmation: true }, 'owner'))
      .rejects.toThrow('Confirm whether your saved key belongs to xAI Grok or Groq');
    expect(await EncryptionService.decryptVaultKey(asRow(value, 'GROK'), 'owner')).toBe('private-key');
    await expect(EncryptionService.decryptVaultKey(asRow(value, 'GROQ'), 'owner')).rejects.toThrow('Decryption failure');
  });
  it('rejects legacy, stripped-version and relabeled legacy keys without downgrade fallback', async () => {
    const legacy = await EncryptionService.encrypt('legacy-key');
    await expect(EncryptionService.decryptVaultKey(asRow(legacy), 'owner-a')).rejects.toThrow('security upgrade');
    const relabeled = asRow({ ...legacy, encryptedData: VAULT_KEY_PREFIX + legacy.encryptedData });
    await expect(EncryptionService.decryptVaultKey(relabeled, 'owner-a')).rejects.toThrow('Decryption failure');
    const bound = await EncryptionService.encryptVaultKey('new-key', 'owner-a', 'CLAUDE');
    const stripped = { ...bound, encryptedData: bound.encryptedData.slice(VAULT_KEY_PREFIX.length) };
    await expect(EncryptionService.decryptVaultKey(asRow(stripped), 'owner-a')).rejects.toThrow('security upgrade');
    await expect(EncryptionService.decrypt(stripped.encryptedData, stripped.iv, stripped.authTag, stripped.salt))
      .rejects.toThrow('Decryption failure');
  });
  it('requires an explicit owner and provider when saving or loading a key', async () => {
    await expect(EncryptionService.encryptVaultKey('key', '', 'CLAUDE')).rejects.toThrow('required');
    await expect(EncryptionService.encryptVaultKey('key', 'owner', '')).rejects.toThrow('required');
    const value = await EncryptionService.encryptVaultKey('key', 'owner', 'CLAUDE');
    await expect(EncryptionService.decryptVaultKey(asRow(value), '')).rejects.toThrow('required');
  });
});
