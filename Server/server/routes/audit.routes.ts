import { Router } from 'express';
import { auditRepo } from '../repositories/audit.repo.ts';
import { requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { parseListQuery } from '../utils/query.ts';

export const auditRouter = Router();

auditRouter.use(requireRole('admin', 'accountant'));

auditRouter.get(
  '/',
  asyncHandler((req, res) => {
    const q = parseListQuery(
      req.query as Record<string, unknown>,
      ['id', 'createdAt', 'entityType', 'action', 'username'],
      'id',
      'DESC'
    );
    const entityType = typeof req.query.entityType === 'string' && req.query.entityType ? req.query.entityType : undefined;
    const action = typeof req.query.action === 'string' && req.query.action ? req.query.action : undefined;
    const userId = req.query.userId ? Number(req.query.userId) : undefined;
    res.json(auditRepo.list(q, { entityType, action, userId }));
  })
);
