import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env'), quiet: true });
dotenv.config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--apply')) throw new Error('Usage: vault:migrate [--apply]');
  const { migrateVaultKeys } = await import('../services/vault-key-migration.service');
  const { default: prisma } = await import('../config/prisma');
  try {
    const result = await migrateVaultKeys({ apply: args.includes('--apply') });
    console.log(JSON.stringify(result));
    if (result.failed || result.conflicts) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch(() => {
  console.error('Vault key migration failed. Check arguments, configuration and database access; no key data logged.');
  process.exitCode = 1;
});
