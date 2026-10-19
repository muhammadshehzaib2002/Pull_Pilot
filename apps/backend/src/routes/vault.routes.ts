import { Router } from 'express';
import { VaultController } from '../controllers/vault.controller';
import { requireAuth } from '../middlewares/auth.middleware';
import { limitVaultWrites } from '../middlewares/vault-write-limit';

const router = Router();

router.use(requireAuth);
router.get('/', VaultController.getVault);
router.put('/', limitVaultWrites(VaultController.upsertVault));
router.delete('/', VaultController.deleteVault);

export default router;
