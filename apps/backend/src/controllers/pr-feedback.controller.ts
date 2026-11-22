import type { Request, Response } from 'express';
import { LoopError } from '../services/feedback-loop/workflow.service';
import { prFeedbackStats } from '../services/pr-feedback/stats.service';

export const PrFeedbackController = {
  async stats(req: Request, res: Response) {
    try { return res.json(await prFeedbackStats(String(req.params.id), req.auth!.userId)); }
    catch (err) {
      if (err instanceof LoopError) return res.status(err.status).json({ error: err.message });
      return res.status(503).json({ error: 'PR feedback is unavailable right now. Reload to retry.' });
    }
  },
};
