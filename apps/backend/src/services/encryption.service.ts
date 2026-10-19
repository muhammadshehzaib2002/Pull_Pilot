import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'crypto';

export const VAULT_KEY_PREFIX = 'v2:';

export interface EncryptedVaultKey {
  encryptedGeminiKey: string;
  iv: string;
  authTag: string;
  salt: string;
  provider: string;
  needsProviderConfirmation?: boolean;
}

export class EncryptionService {
  private static readonly ALGORITHM = 'aes-256-gcm';
  private static readonly KEY_LENGTH = 32; // 256-bit key
  private static readonly IV_LENGTH = 16;
  private static readonly SALT_LENGTH = 16;
  private static readonly AUTH_TAG_LENGTH = 16;
  private static active = 0;
  private static readonly waiting: Array<() => void> = [];

  /**
   * Reads the master key from the environment. There is deliberately NO
   * fallback: a missing/weak ENCRYPTION_KEY must fail loudly at the boundary
   * rather than silently encrypting everything under a known dev value.
   */
  private static getMasterKey(): string {
    const rawKey = process.env.ENCRYPTION_KEY;
    if (!rawKey || rawKey.length < 16) {
      throw new Error(
        'ENCRYPTION_KEY is missing or too short (min 16 chars). Refusing to operate the vault with an insecure key.',
      );
    }
    return rawKey;
  }

  /**
   * Derive a 256-bit key from the master key and a per-record salt. A unique
   * salt per record means the same ENCRYPTION_KEY never produces the same
   * derived key twice, which defeats precomputation across records.
   */
  private static async deriveKey(salt: Buffer): Promise<Buffer> {
    const master = this.getMasterKey();
    if (this.active >= 4) {
      if (this.waiting.length >= 64) throw new Error('Encryption capacity exceeded');
      await new Promise<void>(resolve => this.waiting.push(resolve));
    } else { this.active++; }
    try {
      return await new Promise<Buffer>((resolve, reject) => {
        scrypt(master, salt, this.KEY_LENGTH, (error, key) => error ? reject(error) : resolve(key));
      });
    } finally {
      const next = this.waiting.shift();
      if (next) next(); else this.active--;
    }
  }

  private static decodeHex(value: string, length?: number): Buffer {
    if (typeof value !== 'string' || value.length % 2 !== 0 || /[^0-9a-f]/i.test(value) ||
        (length !== undefined && value.length !== length * 2)) {
      throw new Error('Invalid encrypted record');
    }
    return Buffer.from(value, 'hex');
  }

  private static vaultContext(ownerId: string, provider: string): Buffer {
    if (typeof ownerId !== 'string' || !ownerId || typeof provider !== 'string' || !provider) {
      throw new Error('Vault owner and provider are required');
    }
    return Buffer.from(JSON.stringify(['pullpilot:vault-key', 2, ownerId, provider]), 'utf8');
  }

  static async encryptVaultKey(text: string, ownerId: string, provider: string) {
    const sealed = await this.encrypt(text, this.vaultContext(ownerId, provider));
    return { ...sealed, encryptedData: VAULT_KEY_PREFIX + sealed.encryptedData };
  }

  static async decryptVaultKey(record: EncryptedVaultKey, expectedOwnerId: string): Promise<string> {
    if (record.needsProviderConfirmation) {
      throw new Error('Confirm whether your saved key belongs to xAI Grok or Groq by selecting its provider and re-saving it in the API Key Vault.');
    }
    if (!record.encryptedGeminiKey.startsWith(VAULT_KEY_PREFIX)) {
      throw new Error('Saved AI key requires a security upgrade. Re-save it in the API Key Vault.');
    }
    return this.decrypt(record.encryptedGeminiKey.slice(VAULT_KEY_PREFIX.length), record.iv,
      record.authTag, record.salt, this.vaultContext(expectedOwnerId, record.provider));
  }

  static async encrypt(text: string, aad?: Buffer): Promise<{
    encryptedData: string;
    iv: string;
    authTag: string;
    salt: string;
  }> {
    try {
      const salt = randomBytes(this.SALT_LENGTH);
      const iv = randomBytes(this.IV_LENGTH);
      const key = await this.deriveKey(salt);
      const cipher = createCipheriv(this.ALGORITHM, key, iv, { authTagLength: this.AUTH_TAG_LENGTH });
      if (aad) cipher.setAAD(aad);

      let encrypted = cipher.update(text, 'utf8', 'hex');
      encrypted += cipher.final('hex');
      const authTag = cipher.getAuthTag().toString('hex');

      return {
        encryptedData: encrypted,
        iv: iv.toString('hex'),
        authTag,
        salt: salt.toString('hex'),
      };
    } catch (error) {
      // Let configuration errors (missing key) surface as-is.
      if (error instanceof Error && error.message.startsWith('ENCRYPTION_KEY')) throw error;
      console.error('Encryption failed');
      throw new Error('Encryption failure occurred');
    }
  }

  static async decrypt(
    encryptedData: string,
    ivHex: string,
    authTagHex: string,
    saltHex: string,
    aad?: Buffer,
  ): Promise<string> {
    try {
      const salt = this.decodeHex(saltHex, this.SALT_LENGTH);
      const iv = this.decodeHex(ivHex, this.IV_LENGTH);
      const authTag = this.decodeHex(authTagHex, this.AUTH_TAG_LENGTH);
      const encrypted = this.decodeHex(encryptedData);
      const key = await this.deriveKey(salt);
      const decipher = createDecipheriv(this.ALGORITHM, key, iv, { authTagLength: this.AUTH_TAG_LENGTH });

      if (aad) decipher.setAAD(aad);
      decipher.setAuthTag(authTag);

      return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('ENCRYPTION_KEY')) throw error;
      console.error('Decryption failed');
      throw new Error('Decryption failure - key may be compromised or invalid.');
    }
  }
}
