import { Router } from 'express';
import { WebhookController } from '../controllers/webhook.controller';
import { githubWebhookBodyHandlers } from '../middlewares/request-body.middleware';

const router = Router();

// POST /api/webhooks/github
// Header checks -> bounded raw bytes -> signature -> JSON -> controller.
router.post('/github', ...githubWebhookBodyHandlers(), WebhookController.handleGitHubEvent);

export default router;
