import { Router } from 'express';
import { store } from '../../db/store.ts';
import { requireInternalHmac } from '../../middleware/hmac.ts';

export const jobsRouter = Router();

jobsRouter.post('/internal/tick', requireInternalHmac, (_req, res) => {
  const ranAt = new Date().toISOString();
  store.appendAudit('system:scheduler', 'INTERNAL_TICK_EXECUTED', 'jobs:tick', { ranAt });
  res.json({
    ok: true,
    ranAt,
    processedJobs: 0,
    auditChainValid: store.verifyAuditChain().valid,
  });
});
